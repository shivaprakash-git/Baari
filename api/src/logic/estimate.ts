import { CONFIG } from '../config.js';
import type { EstimateResult, QueueStatus, Token } from '../types.js';

export const STALE_SERVING_MS = 15 * 60 * 1000;
export const BE_BACK_EARLY_MS = 15 * 60 * 1000;
const ROUND_MS = 5 * 60 * 1000;

/**
 * Computes secondsPerToken as the median gap between the last 10 served times.
 * Returns DEFAULT_SECONDS_PER_TOKEN (120) until at least 3 tokens are served.
 */
export function computeSecondsPerToken(tokens: readonly Token[]): number {
  const servedTimes = tokens
    .filter((t) => t.status === 'served' && t.servedAt !== null)
    .map((t) => Date.parse(t.servedAt as string))
    .filter((ms) => Number.isFinite(ms))
    .sort((a, b) => a - b);

  if (servedTimes.length < 3) {
    return CONFIG.DEFAULT_SECONDS_PER_TOKEN;
  }

  const recent = servedTimes.slice(-11); // up to 10 consecutive gaps
  const gaps: number[] = [];
  for (let i = 1; i < recent.length; i += 1) {
    const prev = recent[i - 1];
    const curr = recent[i];
    if (prev !== undefined && curr !== undefined) {
      const gapSec = (curr - prev) / 1000;
      if (gapSec > 0) gaps.push(gapSec);
    }
  }

  if (gaps.length === 0) return CONFIG.DEFAULT_SECONDS_PER_TOKEN;
  gaps.sort((a, b) => a - b);
  const mid = Math.floor(gaps.length / 2);
  if (gaps.length % 2 === 1) {
    return Math.round(gaps[mid] ?? CONFIG.DEFAULT_SECONDS_PER_TOKEN);
  }
  const low = gaps[mid - 1] ?? CONFIG.DEFAULT_SECONDS_PER_TOKEN;
  const high = gaps[mid] ?? CONFIG.DEFAULT_SECONDS_PER_TOKEN;
  return Math.round((low + high) / 2);
}

/** Rounds a Date to the nearest 5-minute mark. */
export function roundToFiveMinutes(date: Date): Date {
  return new Date(Math.round(date.getTime() / ROUND_MS) * ROUND_MS);
}

/** Formats a Date in 12-hour clock format like "7:40 am" in Asia/Kolkata. */
export function formatClockIst(date: Date): string {
  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const ist = new Date(date.getTime() + IST_OFFSET_MS);
  const h24 = ist.getUTCHours();
  const m = ist.getUTCMinutes();
  const period = h24 >= 12 ? 'pm' : 'am';
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  const mm = String(m).padStart(2, '0');
  return `${h12}:${mm} ${period}`;
}

export interface ComputeEstimateInput {
  queueStatus: QueueStatus;
  serviceStart: string;
  peopleAhead: number;
  tokens: readonly Token[];
  now?: Date;
}

/**
 * PRD estimate & be-back-by rule:
 * - Hide ("Estimate unavailable") when paused, or when serving and nobody has been served for 15 minutes.
 * - Before serving starts: max(now, serviceStart) + peopleAhead * secondsPerToken.
 * - While serving: now + peopleAhead * secondsPerToken.
 * - Rounded to 5 minutes ("about 7:40 am").
 * - beBackBy = estimate - 15 min, never earlier than now.
 */
export function computeEstimate(input: ComputeEstimateInput): EstimateResult {
  const now = input.now ?? new Date();
  const secondsPerToken = computeSecondsPerToken(input.tokens);

  if (input.queueStatus === 'paused') {
    return {
      secondsPerToken,
      estimatedAt: null,
      beBackBy: null,
      estimatedLabel: null,
      beBackByLabel: null,
      unavailableReason: 'paused',
    };
  }

  if (input.queueStatus === 'serving') {
    const servedMs = input.tokens
      .filter((t) => t.servedAt !== null)
      .map((t) => Date.parse(t.servedAt as string))
      .filter((ms) => Number.isFinite(ms));

    const calledMs = input.tokens
      .filter((t) => t.status === 'called' && t.calledAt !== null)
      .map((t) => Date.parse(t.calledAt as string))
      .filter((ms) => Number.isFinite(ms));

    const lastActivity =
      servedMs.length > 0
        ? Math.max(...servedMs)
        : calledMs.length > 0
          ? Math.max(...calledMs)
          : null;

    if (lastActivity !== null && now.getTime() - lastActivity >= STALE_SERVING_MS) {
      return {
        secondsPerToken,
        estimatedAt: null,
        beBackBy: null,
        estimatedLabel: null,
        beBackByLabel: null,
        unavailableReason: 'stale',
      };
    }
  }

  const serviceStartMs = Date.parse(input.serviceStart);
  const baseMs =
    input.queueStatus === 'open' && Number.isFinite(serviceStartMs)
      ? Math.max(now.getTime(), serviceStartMs)
      : now.getTime();

  const rawEstimate = new Date(baseMs + Math.max(0, input.peopleAhead) * secondsPerToken * 1000);
  const roundedEstimate = roundToFiveMinutes(rawEstimate);
  const rawBeBack = roundedEstimate.getTime() - BE_BACK_EARLY_MS;
  const beBackDate = new Date(Math.max(now.getTime(), rawBeBack));

  return {
    secondsPerToken,
    estimatedAt: roundedEstimate.toISOString(),
    beBackBy: beBackDate.toISOString(),
    estimatedLabel: `about ${formatClockIst(roundedEstimate)}`,
    beBackByLabel: formatClockIst(beBackDate),
    unavailableReason: null,
  };
}
