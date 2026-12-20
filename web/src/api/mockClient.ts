import {
  buildTurnNearSms,
  callNext as logicCallNext,
  computeEstimate,
  computeTurnProgress,
  countWaiting,
  deriveTokenViewState,
  formatColdNightBanner,
  generateJoinKey,
  generateQueueId,
  generateTokenId,
  markMissedAndCallNext,
  nextServiceStartIso,
  normalizeIndianPhone,
  peopleAhead,
  recallToken as logicRecallToken,
  sortWaitingQueue,
  startServing,
  ttlFromNow,
} from '@shared/logic/index';
import type {
  AlertDeliveryStatus,
  DisplayTokenState,
  OperatorQueue,
  OperatorTokenRow,
  PublicQueue,
  PublicToken,
  Queue,
  Token,
  TokenView,
  WarmPlace,
} from '@shared/types';
import { ApiError, type BaariApiClient } from './client';

const STORE_KEY = 'baari:mock-db-v2';
const LOCKOUT_MAX_ATTEMPTS = 5;

interface MockQueueEntry extends Queue {
  mockPin: string;
  failedPinAttempts: number;
  lockedUntil: number | null;
}

interface MockDb {
  queues: Record<string, MockQueueEntry>;
  tokens: Record<string, Token>;
  flags: {
    offline: boolean;
    conflictOnce: boolean;
    staleServing: boolean;
  };
}

const DEMO_PLACES: WarmPlace[] = [
  {
    name: 'Gate 2 Night Shelter (Rain Basera)',
    walkingMinutes: 3,
    note: 'Warm mats, drinking water, seating inside.',
  },
  {
    name: 'OPD Waiting Hall Annex',
    walkingMinutes: 2,
    note: 'Covered indoor benches near pharmacy gate.',
  },
];

function nowIso(): string {
  return new Date().toISOString();
}

function createSeedDb(): MockDb {
  const now = new Date();
  const ts = now.toISOString();
  const ttl = ttlFromNow(now);
  const tokens: Record<string, Token> = {};

  for (let n = 1; n <= 47; n += 1) {
    const tokenId = n === 47 ? 'demoTok047' : `demoTok${String(n).padStart(3, '0')}`;
    const isServed = n < 32;
    const isCalled = n === 32;
    const hasPhone = n === 32 || n === 33 || n === 34 || n === 47;
    tokens[tokenId] = {
      tokenId,
      queueId: 'DEMO26',
      number: n,
      status: isServed ? 'served' : isCalled ? 'called' : 'waiting',
      recalled: false,
      name: n === 47 ? 'Meera' : n === 32 ? 'Ramesh' : n === 33 ? 'Sita' : undefined,
      phone: hasPhone ? `+9198765000${String(n).padStart(2, '0')}` : undefined,
      lang: n % 2 === 0 ? 'hi' : 'en',
      issuedBy: 'self',
      joinedAt: new Date(now.getTime() - (60 - n) * 60_000).toISOString(),
      calledAt:
        isServed || isCalled ? new Date(now.getTime() - (33 - n) * 120_000).toISOString() : null,
      servedAt: isServed ? new Date(now.getTime() - (32 - n) * 120_000).toISOString() : null,
      alertedAt: n <= 42 ? ts : null,
      alertDelivery: !hasPhone ? 'no_phone' : n <= 42 ? 'sent' : 'pending',
      ttl,
    };
  }

  return {
    queues: {
      DEMO26: {
        queueId: 'DEMO26',
        name: 'AIIMS Gate 2 — General OPD',
        serviceStart: nextServiceStartIso('07:00', now),
        status: 'serving',
        joinKey: 'warm2026',
        pinHash: 'mock-salted-hash',
        mockPin: '1234',
        nextNumber: 48,
        nowServing: 32,
        version: 32,
        coldNight: true,
        coldLowC: 6,
        places: DEMO_PLACES,
        createdAt: ts,
        ttl,
        failedPinAttempts: 0,
        lockedUntil: null,
      },
    },
    tokens,
    flags: {
      offline: false,
      conflictOnce: false,
      staleServing: false,
    },
  };
}

function readDb(): MockDb {
  try {
    const raw = window.localStorage.getItem(STORE_KEY);
    if (!raw) {
      const seed = createSeedDb();
      window.localStorage.setItem(STORE_KEY, JSON.stringify(seed));
      return seed;
    }
    return JSON.parse(raw) as MockDb;
  } catch {
    return createSeedDb();
  }
}

function writeDb(db: MockDb): void {
  try {
    window.localStorage.setItem(STORE_KEY, JSON.stringify(db));
    window.dispatchEvent(new CustomEvent('baari:mock-updated'));
  } catch {
    /* ignore */
  }
}

function assertOnline(db: MockDb): void {
  if (db.flags.offline) {
    throw new ApiError(0, 'NETWORK_ERROR', 'Simulated offline mode.');
  }
}

function toPublicToken(t: Token): PublicToken {
  const { phone: _phone, alertDelivery: _delivery, ...rest } = t;
  void _phone;
  void _delivery;
  return rest;
}

function tokensForQueue(db: MockDb, queueId: string): Token[] {
  return Object.values(db.tokens).filter((t) => t.queueId === queueId);
}

function resolveDelivery(t: Token): AlertDeliveryStatus {
  if (t.alertDelivery && t.alertDelivery !== 'pending') return t.alertDelivery;
  if (!t.phone) return 'no_phone';
  return t.alertedAt ? 'sent' : 'pending';
}

function toPublicQueue(db: MockDb, q: MockQueueEntry): PublicQueue {
  const toks = tokensForQueue(db, q.queueId);
  return {
    queueId: q.queueId,
    name: q.name,
    status: q.status,
    nowServing: q.nowServing,
    waitingCount: countWaiting(toks),
    serviceStart: q.serviceStart,
    coldNight: q.coldNight,
    coldLowC: q.coldLowC,
    places: q.places,
  };
}

function toOperatorQueue(db: MockDb, q: MockQueueEntry): OperatorQueue {
  const toks = tokensForQueue(db, q.queueId);
  const waitingOrdered = sortWaitingQueue(toks).map((t) => ({
    number: t.number,
    name: t.name,
    recalled: t.recalled,
    issuedBy: t.issuedBy,
  }));
  const missedNumbers = toks
    .filter((t) => t.status === 'missed')
    .map((t) => t.number)
    .sort((a, b) => a - b);

  return {
    ...toPublicQueue(db, q),
    version: q.version,
    joinKey: q.joinKey,
    nextNumber: q.nextNumber,
    servedCount: toks.filter((t) => t.status === 'served').length,
    missedNumbers,
    waitingTokens: waitingOrdered,
    operatorPhone: q.operatorPhone,
    lat: q.lat,
    lon: q.lon,
    updatedAt: nowIso(),
  };
}

function saveOutcomeTokens(db: MockDb, updatedTokens: Token[]): void {
  for (const t of updatedTokens) {
    db.tokens[t.tokenId] = t;
  }
}

export function createMockClient(): BaariApiClient {
  return {
    mode: 'mock',

    async createQueue(input) {
      const db = readDb();
      assertOnline(db);
      const name = input.name.trim();
      if (name.length < 2) throw new ApiError(400, 'BAD_INPUT', 'Place name is required.');
      if (!/^\d{4}$/.test(input.pin.trim())) {
        throw new ApiError(400, 'BAD_INPUT', 'PIN must be 4 digits.');
      }
      const normalizedOpPhone = input.operatorPhone
        ? normalizeIndianPhone(input.operatorPhone)
        : null;
      if (input.operatorPhone && !normalizedOpPhone) {
        throw new ApiError(400, 'BAD_INPUT', 'Invalid operator phone number.');
      }

      const now = new Date();
      const queueId = generateQueueId();
      const joinKey = generateJoinKey();
      const q: MockQueueEntry = {
        queueId,
        name,
        serviceStart: nextServiceStartIso(input.serviceStart, now),
        status: 'open',
        joinKey,
        pinHash: `mock-hash-${input.pin}`,
        mockPin: input.pin.trim(),
        nextNumber: 1,
        nowServing: 0,
        version: 1,
        operatorPhone: normalizedOpPhone ?? undefined,
        lat: input.lat,
        lon: input.lon,
        coldNight: false,
        coldLowC: null,
        places: (input.places ?? []).slice(0, 5),
        createdAt: now.toISOString(),
        ttl: ttlFromNow(now),
        failedPinAttempts: 0,
        lockedUntil: null,
      };
      db.queues[queueId] = q;
      writeDb(db);

      return {
        queueId,
        joinKey,
        operatorToken: `mock-op-${queueId}-${Date.now()}`,
        queue: toPublicQueue(db, q),
      };
    },

    async login(queueId, pin) {
      const db = readDb();
      assertOnline(db);
      const q = db.queues[queueId];
      if (!q) throw new ApiError(404, 'NOT_FOUND', 'Queue not found.');
      if (q.lockedUntil && q.lockedUntil > Date.now()) {
        throw new ApiError(401, 'LOCKED_OUT', 'Too many wrong attempts. Try again in 2 minutes.');
      }
      if (q.mockPin !== pin) {
        q.failedPinAttempts += 1;
        if (q.failedPinAttempts >= LOCKOUT_MAX_ATTEMPTS) {
          q.lockedUntil = Date.now() + 2 * 60_000;
          q.failedPinAttempts = 0;
          writeDb(db);
          throw new ApiError(401, 'LOCKED_OUT', 'Too many wrong attempts. Try again in 2 minutes.');
        }
        writeDb(db);
        throw new ApiError(401, 'BAD_PIN', 'Incorrect PIN.');
      }
      q.failedPinAttempts = 0;
      q.lockedUntil = null;
      writeDb(db);
      return {
        operatorToken: `mock-op-${queueId}-${Date.now()}`,
        joinKey: q.joinKey,
      };
    },

    async getQueue(queueId) {
      const db = readDb();
      assertOnline(db);
      const q = db.queues[queueId];
      if (!q) throw new ApiError(404, 'NOT_FOUND', 'Queue not found.');
      return toPublicQueue(db, q);
    },

    async getOperatorQueue(queueId, _operatorToken) {
      void _operatorToken;
      const db = readDb();
      assertOnline(db);
      const q = db.queues[queueId];
      if (!q) throw new ApiError(404, 'NOT_FOUND', 'Queue not found.');
      return toOperatorQueue(db, q);
    },

    async getOperatorTokens(queueId, _operatorToken) {
      void _operatorToken;
      const db = readDb();
      assertOnline(db);
      const q = db.queues[queueId];
      if (!q) throw new ApiError(404, 'NOT_FOUND', 'Queue not found.');
      const tokens: OperatorTokenRow[] = tokensForQueue(db, queueId)
        .sort((a, b) => a.number - b.number)
        .map((t) => ({
          tokenId: t.tokenId,
          number: t.number,
          name: t.name,
          phone: t.phone,
          status: t.status,
          recalled: t.recalled,
          issuedBy: t.issuedBy,
          lang: t.lang,
          joinedAt: t.joinedAt,
          calledAt: t.calledAt,
          servedAt: t.servedAt,
          alertedAt: t.alertedAt,
          alertDelivery: resolveDelivery(t),
        }));
      return { queueId: q.queueId, placeName: q.name, tokens };
    },

    async joinQueue(queueId, input) {
      const db = readDb();
      assertOnline(db);
      const q = db.queues[queueId];
      if (!q) throw new ApiError(404, 'NOT_FOUND', 'Queue not found.');
      if (q.joinKey !== input.joinKey) {
        throw new ApiError(403, 'BAD_JOIN_KEY', 'This QR link key is not valid.');
      }

      if (input.existingTokenId) {
        const existing = db.tokens[input.existingTokenId];
        if (existing && existing.queueId === queueId) {
          return { tokenId: existing.tokenId, number: existing.number, alreadyJoined: true };
        }
      }

      let normalizedPhone: string | undefined;
      if (input.phone && input.phone.trim().length > 0) {
        const p = normalizeIndianPhone(input.phone);
        if (!p) throw new ApiError(400, 'BAD_PHONE', 'Enter a valid 10-digit mobile number.');
        normalizedPhone = p;
        const dup = Object.values(db.tokens).find(
          (t) => t.queueId === queueId && t.phone === normalizedPhone
        );
        if (dup) return { tokenId: dup.tokenId, number: dup.number, alreadyJoined: true };
      }

      if (q.status === 'closed') throw new ApiError(409, 'QUEUE_CLOSED', 'This queue is closed.');

      const now = new Date();
      const number = q.nextNumber;
      q.nextNumber += 1;
      q.version += 1;
      const tokenId = generateTokenId();
      db.tokens[tokenId] = {
        tokenId,
        queueId,
        number,
        status: 'waiting',
        recalled: false,
        name: input.name?.trim() || undefined,
        phone: normalizedPhone,
        lang: input.lang ?? 'en',
        issuedBy: 'self',
        joinedAt: now.toISOString(),
        calledAt: null,
        servedAt: null,
        alertedAt: null,
        alertDelivery: normalizedPhone ? 'pending' : 'no_phone',
        ttl: ttlFromNow(now),
      };
      writeDb(db);
      return { tokenId, number, alreadyJoined: false };
    },

    async issueToken(queueId, _operatorToken, input) {
      void _operatorToken;
      const db = readDb();
      assertOnline(db);
      const q = db.queues[queueId];
      if (!q) throw new ApiError(404, 'NOT_FOUND', 'Queue not found.');
      if (q.status === 'closed') throw new ApiError(409, 'QUEUE_CLOSED', 'This queue is closed.');

      let normalizedPhone: string | undefined;
      if (input.phone && input.phone.trim().length > 0) {
        const p = normalizeIndianPhone(input.phone);
        if (!p) throw new ApiError(400, 'BAD_PHONE', 'Enter a valid 10-digit mobile number.');
        normalizedPhone = p;
      }

      const now = new Date();
      const number = q.nextNumber;
      q.nextNumber += 1;
      q.version += 1;
      const tokenId = generateTokenId();
      db.tokens[tokenId] = {
        tokenId,
        queueId,
        number,
        status: 'waiting',
        recalled: false,
        name: input.name?.trim() || undefined,
        phone: normalizedPhone,
        lang: input.lang ?? 'en',
        issuedBy: 'operator',
        joinedAt: now.toISOString(),
        calledAt: null,
        servedAt: null,
        alertedAt: null,
        alertDelivery: normalizedPhone ? 'pending' : 'no_phone',
        ttl: ttlFromNow(now),
      };
      writeDb(db);
      return { tokenId, number };
    },

    async getToken(tokenId) {
      const db = readDb();
      assertOnline(db);
      const tok = db.tokens[tokenId];
      if (!tok) throw new ApiError(404, 'NOT_FOUND', 'Token not found.');
      const q = db.queues[tok.queueId];
      if (!q) throw new ApiError(404, 'NOT_FOUND', 'Queue not found.');

      const toks = tokensForQueue(db, q.queueId);
      const ahead = peopleAhead(toks, tok.tokenId);
      const displayState = deriveTokenViewState(q.status, tok, ahead);
      const waitingCount = countWaiting(toks);
      const effectiveNow = db.flags.staleServing
        ? new Date(Date.now() + 20 * 60_000)
        : new Date();
      const est = computeEstimate({
        queueStatus: q.status,
        serviceStart: q.serviceStart,
        peopleAhead: ahead,
        tokens: toks,
        now: effectiveNow,
      });

      return {
        tokenId: tok.tokenId,
        number: tok.number,
        status: tok.status,
        displayState,
        recalled: tok.recalled,
        name: tok.name,
        hasPhone: Boolean(tok.phone),
        nowServing: q.nowServing,
        peopleAhead: ahead,
        estimatedAt: est.estimatedAt,
        beBackBy: est.beBackBy,
        estimatedLabel: est.estimatedLabel,
        beBackByLabel: est.beBackByLabel,
        estimateUnavailableReason: est.unavailableReason,
        secondsPerToken: est.secondsPerToken,
        alertedAt: tok.alertedAt,
        progress: computeTurnProgress(displayState, ahead, waitingCount),
        queue: toPublicQueue(db, q),
        updatedAt: nowIso(),
      } satisfies TokenView;
    },

    async callNext(queueId, _operatorToken, version) {
      void _operatorToken;
      const db = readDb();
      assertOnline(db);
      const q = db.queues[queueId];
      if (!q) throw new ApiError(404, 'NOT_FOUND', 'Queue not found.');
      if (db.flags.conflictOnce) {
        db.flags.conflictOnce = false;
        writeDb(db);
        throw new ApiError(409, 'VERSION_CONFLICT', 'Queue updated on another screen.');
      }
      if (q.version !== version) {
        throw new ApiError(409, 'VERSION_CONFLICT', 'Queue updated on another screen.');
      }

      const toks = tokensForQueue(db, queueId);
      const outcome = q.status === 'open' ? startServing(q, toks) : logicCallNext(q, toks);
      for (const alerted of outcome.alertedTokens) {
        alerted.alertDelivery = alerted.phone ? 'sent' : 'no_phone';
        if (alerted.phone) {
          console.info(
            '[mock-sms]',
            buildTurnNearSms({
              lang: alerted.lang,
              tokenNumber: alerted.number,
              place: q.name,
              peopleAhead: peopleAhead(outcome.tokens, alerted.tokenId),
              link: `${window.location.origin}/t/${alerted.tokenId}`,
            })
          );
        }
      }
      db.queues[queueId] = { ...q, ...outcome.queue };
      saveOutcomeTokens(db, outcome.tokens);
      writeDb(db);
      return {
        queueEmpty: outcome.queueEmpty,
        nowServing: outcome.queue.nowServing,
        calledToken: outcome.calledToken ? toPublicToken(outcome.calledToken) : null,
        alertedTokenIds: outcome.alertedTokens.map((t) => t.tokenId),
        version: outcome.queue.version,
      };
    },

    async markMissed(queueId, _operatorToken, version) {
      void _operatorToken;
      const db = readDb();
      assertOnline(db);
      const q = db.queues[queueId];
      if (!q) throw new ApiError(404, 'NOT_FOUND', 'Queue not found.');
      if (q.version !== version) {
        throw new ApiError(409, 'VERSION_CONFLICT', 'Queue updated on another screen.');
      }
      const toks = tokensForQueue(db, queueId);
      const outcome = markMissedAndCallNext(q, toks);
      db.queues[queueId] = { ...q, ...outcome.queue };
      saveOutcomeTokens(db, outcome.tokens);
      writeDb(db);
      return {
        queueEmpty: outcome.queueEmpty,
        nowServing: outcome.queue.nowServing,
        calledToken: outcome.calledToken ? toPublicToken(outcome.calledToken) : null,
        alertedTokenIds: outcome.alertedTokens.map((t) => t.tokenId),
        version: outcome.queue.version,
      };
    },

    async recall(queueId, _operatorToken, number, version) {
      void _operatorToken;
      const db = readDb();
      assertOnline(db);
      const q = db.queues[queueId];
      if (!q) throw new ApiError(404, 'NOT_FOUND', 'Queue not found.');
      if (q.version !== version) {
        throw new ApiError(409, 'VERSION_CONFLICT', 'Queue updated on another screen.');
      }
      const toks = tokensForQueue(db, queueId);
      const res = logicRecallToken(q, toks, number);
      if (!res.recalledToken) throw new ApiError(404, 'NOT_FOUND', 'Missed token number not found.');
      db.queues[queueId] = { ...q, ...res.queue };
      saveOutcomeTokens(db, res.tokens);
      writeDb(db);
      return { recalledToken: toPublicToken(res.recalledToken), version: res.queue.version };
    },

    async setStatus(queueId, _operatorToken, status, version, options) {
      void _operatorToken;
      const db = readDb();
      assertOnline(db);
      const q = db.queues[queueId];
      if (!q) throw new ApiError(404, 'NOT_FOUND', 'Queue not found.');
      if (q.version !== version) {
        throw new ApiError(409, 'VERSION_CONFLICT', 'Queue updated on another screen.');
      }
      q.status = status;
      q.version += 1;
      if (status === 'paused') {
        q.pauseReason = options?.pauseReason ?? 'OTHER';
        q.pauseMessage = options?.pauseMessage ?? null;
        q.expectedResumeAt = options?.expectedResumeAt ?? null;
        q.pauseNotes = options?.pauseNotes ?? null;
        q.pausedAt = nowIso();
      } else {
        q.pauseReason = null;
        q.pauseMessage = null;
        q.expectedResumeAt = null;
        q.pauseNotes = null;
        if (status === 'serving') q.resumedAt = nowIso();
      }
      writeDb(db);
      return toPublicQueue(db, q);
    },

    async coldCheck(queueId, _operatorToken) {
      void _operatorToken;
      const db = readDb();
      assertOnline(db);
      const q = db.queues[queueId];
      if (!q) throw new ApiError(404, 'NOT_FOUND', 'Queue not found.');
      const lowC = 6;
      q.coldNight = true;
      q.coldLowC = lowC;
      writeDb(db);
      return {
        coldNight: true,
        coldLowC: lowC,
        banner: formatColdNightBanner(lowC),
        notifiedOperator: Boolean(q.operatorPhone),
      };
    },

    async getWaitSpots(queueId) {
      const db = readDb();
      assertOnline(db);
      const q = db.queues[queueId];
      if (!q) throw new ApiError(404, 'NOT_FOUND', 'Queue not found.');
      const now = nowIso();
      return q.places.map((p, idx) => ({
        spotId: `demoSpot${idx + 1}`,
        queueId,
        name: p.name,
        type: 'NIGHT_SHELTER' as const,
        walkingMinutes: p.walkingMinutes,
        amenities: ['Drinking water', 'Covered seating'],
        capacity: 30,
        availableSlots: 12,
        status: 'OPEN' as const,
        lastVerifiedAt: now,
        verificationSource: 'DEMO_DATA' as const,
        notes: p.note,
        ttl: ttlFromNow(new Date()),
        isStale: false,
        effectiveStatus: 'OPEN' as const,
      }));
    },

    async upsertWaitSpot(queueId, _operatorToken, input) {
      void _operatorToken;
      const now = nowIso();
      return {
        spotId: input.spotId ?? generateTokenId(),
        queueId,
        name: input.name,
        type: input.type,
        walkingMinutes: input.walkingMinutes,
        amenities: input.amenities,
        capacity: input.capacity ?? null,
        availableSlots: input.availableSlots ?? null,
        status: input.status,
        lastVerifiedAt: now,
        verificationSource: input.verificationSource,
        notes: input.notes,
        ttl: ttlFromNow(new Date()),
        isStale: false,
        effectiveStatus: input.status,
      };
    },

    async updateWaitSpot(queueId, _operatorToken, spotId, input) {
      void _operatorToken;
      const now = nowIso();
      return {
        spotId,
        queueId,
        name: input.name ?? 'Waiting spot',
        type: input.type ?? 'WAITING_HALL',
        walkingMinutes: input.walkingMinutes ?? 5,
        amenities: input.amenities ?? [],
        capacity: input.capacity ?? null,
        availableSlots: input.availableSlots ?? null,
        status: input.status ?? 'OPEN',
        lastVerifiedAt: now,
        verificationSource: input.verificationSource ?? 'OPERATOR_REPORTED',
        notes: input.notes,
        ttl: ttlFromNow(new Date()),
        isStale: false,
        effectiveStatus: input.status ?? 'OPEN',
      };
    },

    async deleteWaitSpot() {
      /* mock no-op */
    },

    async selectWaitSpot(tokenId, spotId, walkingMinutes) {
      const db = readDb();
      const tok = db.tokens[tokenId];
      if (!tok) throw new ApiError(404, 'NOT_FOUND', 'Token not found.');
      tok.selectedSpotId = spotId || null;
      tok.selectedWalkingMinutes = walkingMinutes ?? 0;
      writeDb(db);
      return { selectedSpotId: tok.selectedSpotId, selectedWalkingMinutes: tok.selectedWalkingMinutes };
    },

    async acknowledgeCall(tokenId) {
      const db = readDb();
      const tok = db.tokens[tokenId];
      if (!tok) throw new ApiError(404, 'NOT_FOUND', 'Token not found.');
      if (tok.acknowledgedAt) {
        return { acknowledgedAt: tok.acknowledgedAt, alreadyAcknowledged: true };
      }
      tok.acknowledgedAt = nowIso();
      writeDb(db);
      return { acknowledgedAt: tok.acknowledgedAt, alreadyAcknowledged: false };
    },

    async confirmArrival(tokenId) {
      const db = readDb();
      const tok = db.tokens[tokenId];
      if (!tok) throw new ApiError(404, 'NOT_FOUND', 'Token not found.');
      if (tok.arrivedAt) {
        return { arrivedAt: tok.arrivedAt, alreadyArrived: true };
      }
      tok.arrivedAt = nowIso();
      if (!tok.acknowledgedAt) tok.acknowledgedAt = tok.arrivedAt;
      writeDb(db);
      return { arrivedAt: tok.arrivedAt, alreadyArrived: false };
    },

    async addBackupContact(tokenId, input) {
      const db = readDb();
      const tok = db.tokens[tokenId];
      if (!tok) throw new ApiError(404, 'NOT_FOUND', 'Token not found.');
      if (!input.consent) {
        throw new ApiError(400, 'CONSENT_REQUIRED', 'Explicit consent required.');
      }
      const norm = normalizeIndianPhone(input.phone);
      if (!norm) throw new ApiError(400, 'BAD_PHONE', 'Invalid phone number.');
      const list = tok.backupContacts ?? [];
      const contactId = generateTokenId();
      list.push({
        contactId,
        label: input.label,
        phone: norm,
        lang: input.lang ?? 'en',
        consentedAt: nowIso(),
        consentPurpose: 'Queue turn and departure alerts only (48h retention).',
        revokedAt: null,
      });
      tok.backupContacts = list;
      writeDb(db);
      return {
        contactId,
        backupContacts: list.map((c) => ({
          contactId: c.contactId,
          label: c.label,
          last4: c.phone.slice(-4),
          lang: c.lang,
          consentedAt: c.consentedAt,
          revokedAt: c.revokedAt ?? null,
        })),
      };
    },

    async revokeBackupContact(tokenId, contactId) {
      const db = readDb();
      const tok = db.tokens[tokenId];
      if (!tok) throw new ApiError(404, 'NOT_FOUND', 'Token not found.');
      const list = tok.backupContacts ?? [];
      const target = list.find((c) => c.contactId === contactId);
      if (target) target.revokedAt = nowIso();
      tok.backupContacts = list;
      writeDb(db);
      return {
        backupContacts: list.map((c) => ({
          contactId: c.contactId,
          label: c.label,
          last4: c.phone.slice(-4),
          lang: c.lang,
          consentedAt: c.consentedAt,
          revokedAt: c.revokedAt ?? null,
        })),
      };
    },

    async getQueueEvents() {
      return [];
    },

    async getHandoverSummary(queueId) {
      const db = readDb();
      const q = db.queues[queueId];
      if (!q) throw new ApiError(404, 'NOT_FOUND', 'Queue not found.');
      const toks = tokensForQueue(db, queueId);
      return {
        queueId,
        status: q.status,
        nowServing: q.nowServing,
        waitingCount: countWaiting(toks),
        missedCount: toks.filter((t) => t.status === 'missed').length,
        servedCount: toks.filter((t) => t.status === 'served').length,
        pauseReason: q.pauseReason ?? null,
        expectedResumeAt: q.expectedResumeAt ?? null,
        recentEvents: [],
        generatedAt: nowIso(),
      };
    },
  };
}

export const mockScenario = {
  getFlags() {
    return readDb().flags;
  },
  jumpTokenState(tokenId: string, state: DisplayTokenState) {
    const db = readDb();
    const tok = db.tokens[tokenId];
    if (!tok) return;
    const q = db.queues[tok.queueId];
    if (!q) return;
    const now = new Date();
    const syncAround = (servingNumber: number) => {
      q.nowServing = servingNumber;
      for (const item of Object.values(db.tokens)) {
        if (item.queueId !== q.queueId || item.tokenId === tok.tokenId) continue;
        if (item.number < servingNumber) {
          item.status = 'served';
          item.servedAt = now.toISOString();
        } else if (item.number === servingNumber) {
          item.status = 'called';
          item.calledAt = now.toISOString();
        } else {
          item.status = 'waiting';
          item.recalled = false;
        }
      }
    };
    if (state === 'paused') {
      q.status = 'paused';
      syncAround(Math.max(1, tok.number - 8));
      tok.status = 'waiting';
    } else if (state === 'closed') {
      q.status = 'closed';
      syncAround(Math.max(1, tok.number - 4));
      tok.status = 'waiting';
    } else if (state === 'waiting') {
      q.status = 'serving';
      syncAround(Math.max(1, tok.number - 15));
      tok.status = 'waiting';
      tok.alertedAt = null;
    } else if (state === 'get_ready') {
      q.status = 'serving';
      syncAround(Math.max(1, tok.number - 6));
      tok.status = 'waiting';
      tok.alertedAt = now.toISOString();
    } else if (state === 'your_turn') {
      q.status = 'serving';
      syncAround(tok.number);
      tok.status = 'called';
      tok.calledAt = now.toISOString();
    } else if (state === 'served') {
      q.status = 'serving';
      syncAround(tok.number + 1);
      tok.status = 'served';
      tok.servedAt = now.toISOString();
    } else if (state === 'missed') {
      q.status = 'serving';
      syncAround(tok.number + 1);
      tok.status = 'missed';
    }
    q.version += 1;
    writeDb(db);
  },
  toggleColdNight(queueId: string) {
    const db = readDb();
    const q = db.queues[queueId];
    if (!q) return;
    q.coldNight = !q.coldNight;
    q.coldLowC = q.coldNight ? 6 : 16;
    writeDb(db);
  },
  toggleOffline() {
    const db = readDb();
    db.flags.offline = !db.flags.offline;
    writeDb(db);
    return db.flags.offline;
  },
  toggleStale() {
    const db = readDb();
    db.flags.staleServing = !db.flags.staleServing;
    writeDb(db);
    return db.flags.staleServing;
  },
  armConflictOnce() {
    const db = readDb();
    db.flags.conflictOnce = true;
    writeDb(db);
  },
  fastForward(queueId: string, steps = 5) {
    const db = readDb();
    let q = db.queues[queueId];
    if (!q) return;
    let toks = tokensForQueue(db, queueId);
    for (let i = 0; i < steps; i += 1) {
      const outcome = logicCallNext(q, toks);
      if (outcome.queueEmpty) break;
      q = { ...q, ...outcome.queue };
      toks = outcome.tokens;
    }
    db.queues[queueId] = q;
    saveOutcomeTokens(db, toks);
    writeDb(db);
  },
  resetDemo() {
    writeDb(createSeedDb());
  },
};
