import { CONFIG } from '../config.js';
import type { DisplayTokenState, Queue, QueueStatus, Token } from '../types.js';
import { shouldAlert } from './alert.js';

/**
 * Orders waiting tokens:
 * - Recalled tokens first, ordered FIFO by `recalledAt` (then lowest token number) so a later recall
 *   never jumps ahead of an earlier recalled family.
 * - Then regular waiting tokens by lowest number.
 */
export function sortWaitingQueue(tokens: readonly Token[]): Token[] {
  return tokens
    .filter((t) => t.status === 'waiting')
    .sort((a, b) => {
      if (a.recalled !== b.recalled) return a.recalled ? -1 : 1;
      if (a.recalled && b.recalled) {
        const ra = a.recalledAt ? Date.parse(a.recalledAt) : 0;
        const rb = b.recalledAt ? Date.parse(b.recalledAt) : 0;
        if (Number.isFinite(ra) && Number.isFinite(rb) && ra !== rb) {
          return ra - rb;
        }
      }
      return a.number - b.number;
    });
}

/**
 * People ahead of `targetTokenId`:
 * count of tokens that will be called before this one, INCLUDING the currently `called` token.
 * Recalled waiting tokens are ahead of every non-recalled waiting token.
 */
export function peopleAhead(tokens: readonly Token[], targetTokenId: string): number {
  const target = tokens.find((t) => t.tokenId === targetTokenId);
  if (!target) return 0;
  if (target.status !== 'waiting') return 0;

  const hasCurrentlyCalled = tokens.some((t) => t.status === 'called');
  const orderedWaiting = sortWaitingQueue(tokens);
  const idx = orderedWaiting.findIndex((t) => t.tokenId === targetTokenId);
  if (idx === -1) return 0;

  return idx + (hasCurrentlyCalled ? 1 : 0);
}

export function countWaiting(tokens: readonly Token[]): number {
  return tokens.filter((t) => t.status === 'waiting').length;
}

/** Derives the 7 patient-facing token view states from stored queue & token state. */
export function deriveTokenViewState(
  queueStatus: QueueStatus,
  token: Pick<Token, 'status'>,
  ahead: number
): DisplayTokenState {
  if (queueStatus === 'closed') return 'closed';
  if (token.status === 'called') return 'your_turn';
  if (token.status === 'served') return 'served';
  if (token.status === 'missed') return 'missed';
  if (queueStatus === 'paused') return 'paused';
  if (queueStatus === 'serving' && ahead <= CONFIG.ALERT_WINDOW) return 'get_ready';
  return 'waiting';
}

export function computeTurnProgress(
  state: DisplayTokenState,
  ahead: number,
  waitingCount: number
): number {
  if (state === 'your_turn' || state === 'served') return 1;
  if (state === 'missed' || state === 'closed') return 0;
  const span = Math.max(waitingCount, ahead + 5, 10);
  return Math.max(0.06, Math.min(0.94, 1 - ahead / span));
}

export interface CallNextOutcome {
  queueEmpty: boolean;
  queue: Queue;
  tokens: Token[];
  calledToken: Token | null;
  alertedTokens: Token[];
}

function advanceQueue(
  queue: Queue,
  tokens: readonly Token[],
  markCurrentAs: 'served' | 'missed',
  nextQueueStatus: QueueStatus,
  now: Date
): CallNextOutcome {
  const nowIso = now.toISOString();
  const clonedTokens = tokens.map((t) => ({ ...t }));
  const current = clonedTokens.find((t) => t.status === 'called');

  const orderedWaiting = sortWaitingQueue(clonedTokens);
  const nextCandidate = orderedWaiting[0] ?? null;

  if (!nextCandidate) {
    // If operator tapped "Not here" on the last called token, still mark it missed and return empty.
    if (markCurrentAs === 'missed' && current) {
      current.status = 'missed';
      current.recalled = false;
      return {
        queueEmpty: true,
        queue: { ...queue, status: nextQueueStatus, nowServing: 0, version: queue.version + 1 },
        tokens: clonedTokens,
        calledToken: null,
        alertedTokens: [],
      };
    }
    // PRD rule 5: if nobody is waiting on Call next, return queue empty and change nothing else.
    return {
      queueEmpty: true,
      queue: { ...queue },
      tokens: tokens.map((t) => ({ ...t })),
      calledToken: null,
      alertedTokens: [],
    };
  }

  if (current) {
    current.status = markCurrentAs;
    if (markCurrentAs === 'served') {
      current.servedAt = nowIso;
    }
    current.recalled = false;
  }

  nextCandidate.status = 'called';
  nextCandidate.calledAt = nowIso;
  nextCandidate.recalled = false;
  const graceMinutes = queue.graceMinutes ?? CONFIG.ARRIVAL_GRACE_MINUTES;
  nextCandidate.graceExpiresAt = new Date(now.getTime() + graceMinutes * 60 * 1000).toISOString();

  const updatedQueue: Queue = {
    ...queue,
    status: nextQueueStatus,
    nowServing: nextCandidate.number,
    version: queue.version + 1,
  };

  const alertedTokens: Token[] = [];
  for (const tok of clonedTokens) {
    if (tok.status !== 'waiting') continue;
    const ahead = peopleAhead(clonedTokens, tok.tokenId);
    if (
      shouldAlert({
        queueStatus: updatedQueue.status,
        tokenStatus: tok.status,
        peopleAhead: ahead,
        alertedAt: tok.alertedAt,
      })
    ) {
      tok.alertedAt = nowIso;
      alertedTokens.push(tok);
    }
  }

  return {
    queueEmpty: false,
    queue: updatedQueue,
    tokens: clonedTokens,
    calledToken: nextCandidate,
    alertedTokens,
  };
}

/** Pure PRD Call next transition. */
export function callNext(
  queue: Queue,
  tokens: readonly Token[],
  now: Date = new Date()
): CallNextOutcome {
  return advanceQueue(queue, tokens, 'served', 'serving', now);
}

/** Pure PRD Start serving transition (sets serving, then selects first token). */
export function startServing(
  queue: Queue,
  tokens: readonly Token[],
  now: Date = new Date()
): CallNextOutcome {
  return advanceQueue(queue, tokens, 'served', 'serving', now);
}

/** Pure PRD Not here transition (marks called token missed, then calls next). */
export function markMissedAndCallNext(
  queue: Queue,
  tokens: readonly Token[],
  now: Date = new Date()
): CallNextOutcome {
  return advanceQueue(queue, tokens, 'missed', 'serving', now);
}

/** Pure PRD Recall transition: missed -> waiting + recalled=true (FIFO among recalled tokens). */
export function recallToken(
  queue: Queue,
  tokens: readonly Token[],
  tokenNumber: number,
  now: Date = new Date()
): { queue: Queue; tokens: Token[]; recalledToken: Token | null } {
  const cloned = tokens.map((t) => ({ ...t }));
  const target = cloned.find((t) => t.number === tokenNumber && t.status === 'missed');
  if (!target) {
    return { queue: { ...queue }, tokens: cloned, recalledToken: null };
  }
  target.status = 'waiting';
  target.recalled = true;
  target.recallCount = (target.recallCount ?? 0) + 1;
  target.recalledAt = now.toISOString();
  target.graceExpiresAt = null;
  return {
    queue: { ...queue, version: queue.version + 1 },
    tokens: cloned,
    recalledToken: target,
  };
}

/** FairCall: returns true if a called token's arrival grace window has elapsed. */
export function isGraceExpired(
  token: Pick<Token, 'status' | 'graceExpiresAt'>,
  now: Date = new Date()
): boolean {
  if (token.status !== 'called') return false;
  if (!token.graceExpiresAt) return false;
  const expMs = Date.parse(token.graceExpiresAt);
  if (!Number.isFinite(expMs)) return false;
  return now.getTime() >= expMs;
}
