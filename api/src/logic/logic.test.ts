import { describe, expect, it } from 'vitest';
import type { Queue, Token } from '../types.js';
import {
  buildTurnNearSms,
  callNext,
  computeEstimate,
  computeSecondsPerToken,
  computeTurnProgress,
  countWaiting,
  deriveTokenViewState,
  formatClockIst,
  formatColdNightBanner,
  generateJoinKey,
  generateQueueId,
  generateTokenId,
  markMissedAndCallNext,
  nextServiceStartIso,
  normalizeIndianPhone,
  peopleAhead,
  recallToken,
  roundToFiveMinutes,
  shouldAlert,
  startServing,
  ttlFromNow,
} from './index.js';

function makeQueue(overrides: Partial<Queue> = {}): Queue {
  return {
    queueId: 'AB23CD',
    name: 'District Hospital, Gate 2',
    serviceStart: '2026-12-20T01:30:00.000Z', // 07:00 IST
    status: 'open',
    joinKey: 'join1234',
    pinHash: 'hash',
    nextNumber: 1,
    nowServing: 0,
    version: 1,
    coldNight: false,
    coldLowC: null,
    places: [],
    createdAt: '2026-12-19T15:00:00.000Z',
    ttl: 1800000000,
    ...overrides,
  };
}

function makeToken(number: number, overrides: Partial<Token> = {}): Token {
  return {
    tokenId: `tok-${String(number).padStart(6, '0')}`,
    queueId: 'AB23CD',
    number,
    status: 'waiting',
    recalled: false,
    lang: 'en',
    issuedBy: 'self',
    joinedAt: '2026-12-19T16:00:00.000Z',
    calledAt: null,
    servedAt: null,
    alertedAt: null,
    ttl: 1800000000,
    ...overrides,
  };
}

describe('ids & phone normalization', () => {
  it('generates IDs of the exact PRD lengths and alphabets', () => {
    const seq = (n: number) => Uint8Array.from({ length: n }, (_, i) => i * 7);
    const qid = generateQueueId(seq);
    expect(qid).toHaveLength(6);
    expect(qid).toMatch(/^[A-Z2-9]{6}$/);

    const tid = generateTokenId(seq);
    expect(tid).toHaveLength(10);
    expect(tid).toMatch(/^[A-Za-z0-9_-]{10}$/);

    const jk = generateJoinKey(seq);
    expect(jk).toHaveLength(8);
    expect(jk).toMatch(/^[A-Za-z0-9_-]{8}$/);
  });

  it('normalizes valid Indian mobile numbers to +91<10 digits> and rejects bad ones', () => {
    expect(normalizeIndianPhone('9876543210')).toBe('+919876543210');
    expect(normalizeIndianPhone('+91 98765 43210')).toBe('+919876543210');
    expect(normalizeIndianPhone('09876543210')).toBe('+919876543210');
    expect(normalizeIndianPhone('1234567890')).toBeNull();
    expect(normalizeIndianPhone('98765')).toBeNull();
  });

  it('computes next service start occurrence in IST and TTL', () => {
    // 2026-12-19T18:00:00Z = 2026-12-19 23:30 IST -> next 07:00 IST is 2026-12-20T01:30:00Z
    const lateNight = new Date('2026-12-19T18:00:00.000Z');
    expect(nextServiceStartIso('07:00', lateNight)).toBe('2026-12-20T01:30:00.000Z');
    // Morning before 07:00 IST -> same day 07:00 IST
    const earlyMorning = new Date('2026-12-19T00:00:00.000Z'); // 05:30 IST
    expect(nextServiceStartIso('07:00', earlyMorning)).toBe('2026-12-19T01:30:00.000Z');
    expect(nextServiceStartIso('bad-value', lateNight)).toBe('bad-value');
    expect(nextServiceStartIso('25:99', lateNight)).toBe('25:99');
    expect(ttlFromNow(earlyMorning)).toBe(Math.floor(earlyMorning.getTime() / 1000) + 48 * 3600);
  });
});

describe('peopleAhead & state derivation', () => {
  it('counts called token and recalled tokens ahead of regular waiting tokens', () => {
    const t1 = makeToken(1, { status: 'called' });
    const t2 = makeToken(2, { status: 'waiting' });
    const t3 = makeToken(3, { status: 'waiting' });
    const t4 = makeToken(4, { status: 'waiting', recalled: true });
    const tokens = [t1, t2, t3, t4];
    expect(peopleAhead(tokens, t1.tokenId)).toBe(0);
    expect(peopleAhead(tokens, 'missing')).toBe(0);
    // Token #4 (recalled) jumps ahead of #2 and #3, behind currently called #1 -> 1 ahead
    expect(peopleAhead(tokens, t4.tokenId)).toBe(1);
    // Token #2 is behind #1 (called) and #4 (recalled) -> 2 ahead
    expect(peopleAhead(tokens, t2.tokenId)).toBe(2);
    // Token #3 is behind #1, #4, #2 -> 3 ahead
    expect(peopleAhead(tokens, t3.tokenId)).toBe(3);
    expect(countWaiting(tokens)).toBe(3);
  });

  it('derives all 7 token view states accurately', () => {
    expect(deriveTokenViewState('closed', { status: 'waiting' }, 5)).toBe('closed');
    expect(deriveTokenViewState('serving', { status: 'called' }, 0)).toBe('your_turn');
    expect(deriveTokenViewState('serving', { status: 'served' }, 0)).toBe('served');
    expect(deriveTokenViewState('serving', { status: 'missed' }, 0)).toBe('missed');
    expect(deriveTokenViewState('paused', { status: 'waiting' }, 3)).toBe('paused');
    expect(deriveTokenViewState('serving', { status: 'waiting' }, 10)).toBe('get_ready');
    expect(deriveTokenViewState('serving', { status: 'waiting' }, 11)).toBe('waiting');
    expect(deriveTokenViewState('open', { status: 'waiting' }, 1)).toBe('waiting');

    expect(computeTurnProgress('your_turn', 0, 5)).toBe(1);
    expect(computeTurnProgress('closed', 0, 5)).toBe(0);
    expect(computeTurnProgress('waiting', 5, 10)).toBeGreaterThan(0);
  });
});

describe('estimate & secondsPerToken', () => {
  it('defaults to 120s until 3 tokens are served, then computes median gap of last 10', () => {
    expect(computeSecondsPerToken([makeToken(1, { status: 'served', servedAt: '2026-12-20T01:30:00Z' })])).toBe(120);

    // 4 served tokens with gaps 60s, 180s, 300s -> median is 180s
    const t0 = Date.parse('2026-12-20T01:30:00Z');
    const oddServed = [0, 60, 240, 540].map((s, i) =>
      makeToken(i + 1, { status: 'served', servedAt: new Date(t0 + s * 1000).toISOString() })
    );
    expect(computeSecondsPerToken(oddServed)).toBe(180);

    // 5 served tokens with gaps 60, 120, 180, 600 -> median of middle two = (120+180)/2 = 150
    const evenServed = [0, 60, 180, 360, 960].map((s, i) =>
      makeToken(i + 1, { status: 'served', servedAt: new Date(t0 + s * 1000).toISOString() })
    );
    expect(computeSecondsPerToken(evenServed)).toBe(150);
  });

  it('rounds estimate to 5 min and computes be-back-by 15 min earlier (never before now)', () => {
    const now = new Date('2026-12-20T01:30:00.000Z'); // 07:00 IST
    expect(formatClockIst(now)).toBe('7:00 am');
    expect(roundToFiveMinutes(new Date('2026-12-20T01:32:00.000Z')).toISOString()).toBe(
      '2026-12-20T01:30:00.000Z'
    );

    const est = computeEstimate({
      queueStatus: 'serving',
      serviceStart: '2026-12-20T01:30:00.000Z',
      peopleAhead: 20, // 20 * 120s = 40 min -> 7:40 am, be back by 7:25 am
      tokens: [],
      now,
    });
    expect(est.unavailableReason).toBeNull();
    expect(est.estimatedLabel).toBe('about 7:40 am');
    expect(est.beBackByLabel).toBe('7:25 am');

    // Short wait -> be-back-by clamped to now
    const shortEst = computeEstimate({
      queueStatus: 'serving',
      serviceStart: '2026-12-20T01:30:00.000Z',
      peopleAhead: 2, // 4 min -> 7:05 am, -15 min clamped to 7:00 am
      tokens: [],
      now,
    });
    expect(shortEst.beBackByLabel).toBe('7:00 am');
  });

  it('uses max(now, serviceStart) before serving begins', () => {
    const now = new Date('2026-12-19T18:00:00.000Z'); // 23:30 IST
    const est = computeEstimate({
      queueStatus: 'open',
      serviceStart: '2026-12-20T01:30:00.000Z', // 07:00 IST
      peopleAhead: 5, // 10 min -> about 7:10 am
      tokens: [],
      now,
    });
    expect(est.estimatedLabel).toBe('about 7:10 am');
    expect(est.beBackByLabel).toBe('6:55 am');
  });

  it('hides estimate when paused or when serving is stale (>= 15 min)', () => {
    const now = new Date('2026-12-20T02:00:00.000Z');
    const paused = computeEstimate({
      queueStatus: 'paused',
      serviceStart: '2026-12-20T01:30:00.000Z',
      peopleAhead: 5,
      tokens: [],
      now,
    });
    expect(paused.unavailableReason).toBe('paused');
    expect(paused.estimatedLabel).toBeNull();

    const stale = computeEstimate({
      queueStatus: 'serving',
      serviceStart: '2026-12-20T01:30:00.000Z',
      peopleAhead: 5,
      tokens: [makeToken(1, { status: 'served', servedAt: '2026-12-20T01:40:00.000Z' })],
      now,
    });
    expect(stale.unavailableReason).toBe('stale');
    expect(stale.estimatedLabel).toBeNull();

    // Also stale if a token was called >= 15 min ago and none served yet
    const staleCalled = computeEstimate({
      queueStatus: 'serving',
      serviceStart: '2026-12-20T01:30:00.000Z',
      peopleAhead: 5,
      tokens: [makeToken(1, { status: 'called', calledAt: '2026-12-20T01:40:00.000Z' })],
      now,
    });
    expect(staleCalled.unavailableReason).toBe('stale');
  });
});

describe('shouldAlert & SMS templates', () => {
  it('fires once, only while serving, when waiting and <= 10 ahead', () => {
    expect(shouldAlert({ queueStatus: 'open', tokenStatus: 'waiting', peopleAhead: 3, alertedAt: null })).toBe(false);
    expect(shouldAlert({ queueStatus: 'serving', tokenStatus: 'called', peopleAhead: 0, alertedAt: null })).toBe(false);
    expect(shouldAlert({ queueStatus: 'serving', tokenStatus: 'waiting', peopleAhead: 10, alertedAt: '2026-12-20T01:30:00Z' })).toBe(false);
    expect(shouldAlert({ queueStatus: 'serving', tokenStatus: 'waiting', peopleAhead: 11, alertedAt: null })).toBe(false);
    expect(shouldAlert({ queueStatus: 'serving', tokenStatus: 'waiting', peopleAhead: 10, alertedAt: null })).toBe(true);
  });

  it('formats exact PRD English and Hindi SMS templates and cold-night banner', () => {
    expect(
      buildTurnNearSms({
        lang: 'en',
        tokenNumber: 212,
        place: 'Gate 2',
        peopleAhead: 10,
        link: 'https://baari.app/t/abc',
      })
    ).toBe('Baari: Token 212 at Gate 2. About 10 people ahead. Please come to the gate now. https://baari.app/t/abc');

    expect(
      buildTurnNearSms({
        lang: 'hi',
        tokenNumber: 212,
        place: 'Gate 2',
        peopleAhead: 10,
        link: 'https://baari.app/t/abc',
      })
    ).toBe('Baari: Token 212, Gate 2. Ab lagbhag 10 log aage hain. Kripya abhi gate par aaiye. https://baari.app/t/abc');

    expect(formatColdNightBanner(6)).toBe(
      'Cold night: low of 6 °C. Wait indoors. Your number holds your place.'
    );
  });
});

describe('callNext / startServing / missed / recall', () => {
  it('handles empty queue without mutating state', () => {
    const q = makeQueue({ status: 'serving', nowServing: 0, version: 3 });
    const res = callNext(q, []);
    expect(res.queueEmpty).toBe(true);
    expect(res.queue.version).toBe(3);
    expect(res.calledToken).toBeNull();
  });

  it('startServing -> callNext -> alert fires once -> missed -> recall jumps ahead', () => {
    const t = new Date('2026-12-20T01:30:00.000Z');
    const q0 = makeQueue({ status: 'open' });
    const tokens0 = [makeToken(1), makeToken(2), makeToken(3)];

    // Start serving calls #1 and alerts #2 (1 ahead) & #3 (2 ahead)
    const r1 = startServing(q0, tokens0, t);
    expect(r1.queue.status).toBe('serving');
    expect(r1.calledToken?.number).toBe(1);
    expect(r1.alertedTokens.map((x) => x.number)).toEqual([2, 3]);

    // Not here marks #1 missed and calls #2; alerts do NOT re-fire for #3
    const r2 = markMissedAndCallNext(r1.queue, r1.tokens, new Date(t.getTime() + 60_000));
    expect(r2.tokens.find((x) => x.number === 1)?.status).toBe('missed');
    expect(r2.calledToken?.number).toBe(2);
    expect(r2.alertedTokens).toEqual([]);

    // Recall #1 -> waiting with recalled=true
    const r3 = recallToken(r2.queue, r2.tokens, 1);
    expect(r3.recalledToken?.number).toBe(1);
    expect(r3.recalledToken?.recalled).toBe(true);

    // Calling recall on a non-missed token is a no-op
    const badRecall = recallToken(r3.queue, r3.tokens, 99);
    expect(badRecall.recalledToken).toBeNull();

    // Next Call next serves recalled #1 BEFORE #3 and marks #2 served
    const r4 = callNext(r3.queue, r3.tokens, new Date(t.getTime() + 120_000));
    expect(r4.tokens.find((x) => x.number === 2)?.status).toBe('served');
    expect(r4.calledToken?.number).toBe(1);

    // Marking the final called token missed with nobody waiting sets queueEmpty
    const r5 = callNext(r4.queue, r4.tokens, new Date(t.getTime() + 180_000));
    expect(r5.calledToken?.number).toBe(3);
    const r6 = markMissedAndCallNext(r5.queue, r5.tokens, new Date(t.getTime() + 240_000));
    expect(r6.queueEmpty).toBe(true);
    expect(r6.tokens.find((x) => x.number === 3)?.status).toBe('missed');
  });

  it('property-style: random op sequences never duplicate or lose tokens and double-empty calls are no-ops', () => {
    let seed = 4219;
    const rand = () => {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      return seed / 0x100000000;
    };

    for (let trial = 0; trial < 20; trial += 1) {
      let q = makeQueue({ status: 'open', nextNumber: 1, nowServing: 0, version: 1 });
      let toks: Token[] = [];
      const issued = new Set<number>();
      let nowMs = Date.parse('2026-12-20T01:30:00.000Z');

      for (let step = 0; step < 60; step += 1) {
        nowMs += 30_000;
        const r = rand();
        if (r < 0.45) {
          // Issue new token
          const num = q.nextNumber;
          expect(issued.has(num)).toBe(false);
          issued.add(num);
          q = { ...q, nextNumber: num + 1, version: q.version + 1 };
          toks = [...toks, makeToken(num, { joinedAt: new Date(nowMs).toISOString() })];
        } else if (r < 0.72) {
          const out = q.status === 'open' ? startServing(q, toks, new Date(nowMs)) : callNext(q, toks, new Date(nowMs));
          q = out.queue;
          toks = out.tokens;
        } else if (r < 0.86) {
          const out = markMissedAndCallNext(q, toks, new Date(nowMs));
          q = out.queue;
          toks = out.tokens;
        } else {
          const missed = toks.filter((x) => x.status === 'missed');
          if (missed.length > 0) {
            const pick = missed[Math.floor(rand() * missed.length)];
            if (pick) {
              const out = recallToken(q, toks, pick.number);
              q = out.queue;
              toks = out.tokens;
            }
          }
        }

        // Invariants: unique numbers, at most one token is `called`, alerts never fire when not serving
        const nums = toks.map((x) => x.number);
        expect(new Set(nums).size).toBe(nums.length);
        expect(toks.filter((x) => x.status === 'called').length).toBeLessThanOrEqual(1);
        if (q.status === 'open') {
          expect(toks.every((x) => x.alertedAt === null)).toBe(true);
        }
      }

      // Drain remaining tokens and verify double callNext on empty is a strict no-op
      for (let i = 0; i < 80; i += 1) {
        const out = callNext(q, toks, new Date(nowMs + i * 1000));
        q = out.queue;
        toks = out.tokens;
        if (out.queueEmpty) {
          const beforeVersion = q.version;
          const beforeServing = q.nowServing;
          const again = callNext(q, toks, new Date(nowMs + (i + 1) * 1000));
          expect(again.queueEmpty).toBe(true);
          expect(again.queue.version).toBe(beforeVersion);
          expect(again.queue.nowServing).toBe(beforeServing);
          break;
        }
      }
    }
  });
});
