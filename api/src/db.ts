import type {
  AlertDeliveryStatus,
  BackupContact,
  Lang,
  Queue,
  QueueEvent,
  Token,
  WaitSpot,
} from './types.js';

export class StoreError extends Error {
  readonly code: 'QUEUE_CLOSED' | 'VERSION_CONFLICT' | 'NOT_FOUND';

  constructor(code: 'QUEUE_CLOSED' | 'VERSION_CONFLICT' | 'NOT_FOUND', message: string) {
    super(message);
    this.name = 'StoreError';
    this.code = code;
  }
}

export interface IssueTokenParams {
  queueId: string;
  tokenId: string;
  name?: string;
  phone?: string;
  lang: Lang;
  issuedBy: 'self' | 'operator';
  joinedAt: string;
  ttl: number;
}

export interface IssueTokenResult {
  token: Token;
  alreadyJoined: boolean;
}

export interface QueueWithColdMeta extends Queue {
  /** Tracks whether the cold-night operator SMS was already sent once. */
  coldOperatorAlertedAt?: string | null;
}

/** Returns true when a DynamoDB Unix-seconds TTL timestamp has elapsed. */
export function isItemExpired(ttl: number | undefined, nowMs: number = Date.now()): boolean {
  if (typeof ttl !== 'number' || !Number.isFinite(ttl)) return false;
  return ttl <= Math.floor(nowMs / 1000);
}

export interface TokenUpdatePatch {
  selectedSpotId?: string | null;
  selectedWalkingMinutes?: number | null;
  acknowledgedAt?: string | null;
  arrivedAt?: string | null;
  backupContacts?: BackupContact[];
}

/**
 * Storage adapter interface mirroring the single-table DynamoDB `baari` semantics:
 * - Queue item:      PK=Q#<queueId>, SK=META
 * - Token item:      PK=Q#<queueId>, SK=T#<5-digit>, GSI1PK=TOKEN#<tokenId>
 * - Phone lock item: PK=Q#<queueId>, SK=PH#<phone>
 * - WaitSpot item:   PK=Q#<queueId>, SK=WS#<spotId>
 * - Event item:      PK=Q#<queueId>, SK=EV#<timestamp>#<eventId>
 */
export interface BaariStore {
  createQueue(queue: QueueWithColdMeta): Promise<void>;
  getQueue(queueId: string): Promise<QueueWithColdMeta | null>;
  listOpenQueuesWithLocation(): Promise<QueueWithColdMeta[]>;
  /** Atomic ADD nextNumber conditional on status != 'closed' + phone lock idempotency. */
  issueTokenAtomic(params: IssueTokenParams): Promise<IssueTokenResult>;
  /** Single Query for all tokens of a queue. */
  listQueueTokens(queueId: string): Promise<Token[]>;
  /** GSI1 lookup by tokenId. */
  getTokenById(tokenId: string): Promise<Token | null>;
  /** Conditional update on queue `version` (throws VERSION_CONFLICT if stale). */
  commitQueueTransition(params: {
    queueId: string;
    expectedVersion: number;
    nextQueue: QueueWithColdMeta;
    updatedTokens: Token[];
    events?: QueueEvent[];
  }): Promise<void>;
  /** Conditional write on `alertedAt === null` so turn-near SMS sends at most once. */
  claimTokenAlert(queueId: string, tokenNumber: number, alertedAt: string): Promise<boolean>;
  /** Conditional write on `departureAlertedAt === null` so departure SMS sends at most once. */
  claimTokenDepartureAlert(queueId: string, tokenNumber: number, alertedAt: string): Promise<boolean>;
  /** Persists the operator-visible alert delivery status (`sent` | `failed` | `no_phone`). */
  recordTokenAlertDelivery(
    queueId: string,
    tokenNumber: number,
    delivery: AlertDeliveryStatus
  ): Promise<void>;
  /** Applies safe patient-initiated token patches (WaitSpot selection, ack, arrive, backup contacts). */
  updateTokenFields(
    queueId: string,
    tokenNumber: number,
    patch: TokenUpdatePatch
  ): Promise<Token | null>;
  /** Persists cold-night flag & returns true only the first time operator alert should fire. */
  markColdNight(queueId: string, coldLowC: number, nowIso: string): Promise<boolean>;
  /** SafeWait WaitSpot CRUD. */
  upsertWaitSpot(spot: WaitSpot): Promise<void>;
  getWaitSpot(queueId: string, spotId: string): Promise<WaitSpot | null>;
  listWaitSpots(queueId: string): Promise<WaitSpot[]>;
  deleteWaitSpot(queueId: string, spotId: string): Promise<boolean>;
  /** Append-only Event history with optional idempotencyKey deduplication. */
  appendEvent(event: QueueEvent): Promise<boolean>;
  listQueueEvents(queueId: string, limit?: number): Promise<QueueEvent[]>;
  listTokenEvents(queueId: string, tokenId: string, limit?: number): Promise<QueueEvent[]>;
}

interface PhoneLockRecord {
  tokenId: string;
  ttl: number;
}

/**
 * In-memory implementation of BaariStore preserving all single-table semantics
 * (TTL, GSI1 tokenId index, phone lock, atomic nextNumber, version-conditional writes).
 */
export function createInMemoryStore(): BaariStore {
  const queues = new Map<string, QueueWithColdMeta>();
  const tokensByQueue = new Map<string, Map<number, Token>>();
  const tokenIndex = new Map<string, { queueId: string; number: number }>(); // GSI1: TOKEN#<tokenId>
  const phoneLocks = new Map<string, Map<string, PhoneLockRecord>>(); // PH#<phone>
  const waitSpotsByQueue = new Map<string, Map<string, WaitSpot>>(); // WS#<spotId>
  const eventsByQueue = new Map<string, QueueEvent[]>(); // EV#<ts>#<eventId>
  const eventIdempotencyKeys = new Map<string, Set<string>>();

  function cloneQueue(q: QueueWithColdMeta): QueueWithColdMeta {
    return {
      ...q,
      places: q.places.map((p) => ({ ...p })),
    };
  }

  function cloneToken(t: Token): Token {
    return {
      ...t,
      backupContacts: t.backupContacts ? t.backupContacts.map((c) => ({ ...c })) : undefined,
    };
  }

  function cloneSpot(s: WaitSpot): WaitSpot {
    return { ...s, amenities: [...s.amenities] };
  }

  function cloneEvent(e: QueueEvent): QueueEvent {
    return {
      ...e,
      metadata: e.metadata ? { ...e.metadata } : undefined,
    };
  }

  function pushEventInternal(event: QueueEvent): boolean {
    let keys = eventIdempotencyKeys.get(event.queueId);
    if (!keys) {
      keys = new Set<string>();
      eventIdempotencyKeys.set(event.queueId, keys);
    }
    if (event.idempotencyKey && keys.has(event.idempotencyKey)) {
      return false;
    }
    if (event.idempotencyKey) {
      keys.add(event.idempotencyKey);
    }
    const list = eventsByQueue.get(event.queueId) ?? [];
    list.push(cloneEvent(event));
    eventsByQueue.set(event.queueId, list);
    return true;
  }

  return {
    async createQueue(queue) {
      queues.set(queue.queueId, cloneQueue(queue));
      if (!tokensByQueue.has(queue.queueId)) {
        tokensByQueue.set(queue.queueId, new Map());
      }
      if (!phoneLocks.has(queue.queueId)) {
        phoneLocks.set(queue.queueId, new Map());
      }
    },

    async getQueue(queueId) {
      const q = queues.get(queueId);
      if (!q || isItemExpired(q.ttl)) return null;
      return cloneQueue(q);
    },

    async listOpenQueuesWithLocation() {
      const out: QueueWithColdMeta[] = [];
      for (const q of queues.values()) {
        if (
          !isItemExpired(q.ttl) &&
          q.status === 'open' &&
          typeof q.lat === 'number' &&
          typeof q.lon === 'number'
        ) {
          out.push(cloneQueue(q));
        }
      }
      return out;
    },

    async issueTokenAtomic(params) {
      const q = queues.get(params.queueId);
      if (!q) {
        throw new StoreError('NOT_FOUND', 'Queue not found.');
      }

      const locks = phoneLocks.get(params.queueId) ?? new Map<string, PhoneLockRecord>();
      phoneLocks.set(params.queueId, locks);
      const qTokens = tokensByQueue.get(params.queueId) ?? new Map<number, Token>();
      tokensByQueue.set(params.queueId, qTokens);

      // Idempotent join by phone lock (even if queue later paused, returns existing token)
      if (params.phone) {
        const existingLock = locks.get(params.phone);
        if (existingLock) {
          const ref = tokenIndex.get(existingLock.tokenId);
          if (ref) {
            const existingToken = tokensByQueue.get(ref.queueId)?.get(ref.number);
            if (existingToken) {
              return { token: cloneToken(existingToken), alreadyJoined: true };
            }
          }
        }
      }

      if (q.status === 'closed') {
        throw new StoreError('QUEUE_CLOSED', 'This queue is closed.');
      }

      // Atomic ADD nextNumber 1 conditional on status != closed
      const number = q.nextNumber;
      q.nextNumber += 1;
      q.version += 1;

      const token: Token = {
        tokenId: params.tokenId,
        queueId: params.queueId,
        number,
        status: 'waiting',
        recalled: false,
        name: params.name,
        phone: params.phone,
        lang: params.lang,
        issuedBy: params.issuedBy,
        joinedAt: params.joinedAt,
        calledAt: null,
        servedAt: null,
        alertedAt: null,
        alertDelivery: params.phone ? 'pending' : 'no_phone',
        ttl: params.ttl,
      };

      qTokens.set(number, token);
      tokenIndex.set(token.tokenId, { queueId: params.queueId, number });

      if (params.phone) {
        locks.set(params.phone, { tokenId: token.tokenId, ttl: params.ttl });
      }

      return { token: cloneToken(token), alreadyJoined: false };
    },

    async listQueueTokens(queueId) {
      const qTokens = tokensByQueue.get(queueId);
      if (!qTokens) return [];
      return Array.from(qTokens.values())
        .filter((t) => !isItemExpired(t.ttl))
        .sort((a, b) => a.number - b.number)
        .map(cloneToken);
    },

    async getTokenById(tokenId) {
      const ref = tokenIndex.get(tokenId);
      if (!ref) return null;
      const tok = tokensByQueue.get(ref.queueId)?.get(ref.number);
      if (!tok || isItemExpired(tok.ttl)) return null;
      return cloneToken(tok);
    },

    async commitQueueTransition({ queueId, expectedVersion, nextQueue, updatedTokens, events }) {
      const current = queues.get(queueId);
      if (!current || isItemExpired(current.ttl)) {
        throw new StoreError('NOT_FOUND', 'Queue not found.');
      }
      if (current.version !== expectedVersion) {
        throw new StoreError('VERSION_CONFLICT', 'Queue was updated elsewhere.');
      }
      queues.set(queueId, cloneQueue(nextQueue));
      const qTokens = tokensByQueue.get(queueId) ?? new Map<number, Token>();
      tokensByQueue.set(queueId, qTokens);
      for (const t of updatedTokens) {
        qTokens.set(t.number, cloneToken(t));
        tokenIndex.set(t.tokenId, { queueId, number: t.number });
      }
      if (events) {
        for (const ev of events) {
          pushEventInternal(ev);
        }
      }
    },

    async claimTokenAlert(queueId, tokenNumber, alertedAt) {
      const tok = tokensByQueue.get(queueId)?.get(tokenNumber);
      if (!tok || isItemExpired(tok.ttl) || tok.alertedAt !== null) return false;
      tok.alertedAt = alertedAt;
      return true;
    },

    async claimTokenDepartureAlert(queueId, tokenNumber, alertedAt) {
      const tok = tokensByQueue.get(queueId)?.get(tokenNumber);
      if (!tok || isItemExpired(tok.ttl) || tok.departureAlertedAt) return false;
      tok.departureAlertedAt = alertedAt;
      return true;
    },

    async recordTokenAlertDelivery(queueId, tokenNumber, delivery) {
      const tok = tokensByQueue.get(queueId)?.get(tokenNumber);
      if (!tok || isItemExpired(tok.ttl)) return;
      tok.alertDelivery = delivery;
    },

    async updateTokenFields(queueId, tokenNumber, patch) {
      const tok = tokensByQueue.get(queueId)?.get(tokenNumber);
      if (!tok || isItemExpired(tok.ttl)) return null;
      if (patch.selectedSpotId !== undefined) tok.selectedSpotId = patch.selectedSpotId;
      if (patch.selectedWalkingMinutes !== undefined) {
        tok.selectedWalkingMinutes = patch.selectedWalkingMinutes;
      }
      if (patch.acknowledgedAt !== undefined) tok.acknowledgedAt = patch.acknowledgedAt;
      if (patch.arrivedAt !== undefined) tok.arrivedAt = patch.arrivedAt;
      if (patch.backupContacts !== undefined) {
        tok.backupContacts = patch.backupContacts.map((c) => ({ ...c }));
      }
      return cloneToken(tok);
    },

    async markColdNight(queueId, coldLowC, nowIso) {
      const q = queues.get(queueId);
      if (!q || isItemExpired(q.ttl)) throw new StoreError('NOT_FOUND', 'Queue not found.');
      q.coldNight = true;
      q.coldLowC = coldLowC;
      const shouldNotify = !q.coldOperatorAlertedAt && Boolean(q.operatorPhone);
      if (shouldNotify) {
        q.coldOperatorAlertedAt = nowIso;
      }
      return shouldNotify;
    },

    async upsertWaitSpot(spot) {
      const map = waitSpotsByQueue.get(spot.queueId) ?? new Map<string, WaitSpot>();
      map.set(spot.spotId, cloneSpot(spot));
      waitSpotsByQueue.set(spot.queueId, map);
    },

    async getWaitSpot(queueId, spotId) {
      const s = waitSpotsByQueue.get(queueId)?.get(spotId);
      if (!s || isItemExpired(s.ttl)) return null;
      return cloneSpot(s);
    },

    async listWaitSpots(queueId) {
      const map = waitSpotsByQueue.get(queueId);
      if (!map) return [];
      return Array.from(map.values())
        .filter((s) => !isItemExpired(s.ttl))
        .sort((a, b) => a.walkingMinutes - b.walkingMinutes)
        .map(cloneSpot);
    },

    async deleteWaitSpot(queueId, spotId) {
      const map = waitSpotsByQueue.get(queueId);
      if (!map) return false;
      return map.delete(spotId);
    },

    async appendEvent(event) {
      return pushEventInternal(event);
    },

    async listQueueEvents(queueId, limit = 50) {
      const list = eventsByQueue.get(queueId) ?? [];
      return list
        .filter((e) => !isItemExpired(e.ttl))
        .slice(-limit)
        .reverse()
        .map(cloneEvent);
    },

    async listTokenEvents(queueId, tokenId, limit = 20) {
      const list = eventsByQueue.get(queueId) ?? [];
      return list
        .filter((e) => !isItemExpired(e.ttl) && e.tokenId === tokenId)
        .slice(-limit)
        .reverse()
        .map(cloneEvent);
    },
  };
}
