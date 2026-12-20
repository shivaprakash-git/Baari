import { CONFIG } from '../config.js';
import type {
  Lang,
  QueueStatus,
  Token,
  WalkBackConfidence,
  WalkBackRecommendation,
} from '../types.js';
import {
  computeSecondsPerToken,
  formatClockIst,
  roundToFiveMinutes,
  STALE_SERVING_MS,
} from './estimate.js';

const MIN_GAPS_FOR_MEDIUM = 3;
const MIN_GAPS_FOR_HIGH = 6;
const OUTLIER_MAX_GAP_SEC = 30 * 60; // Ignore 30m+ interruptions when estimating active pace

/**
 * Extract recent served inter-token gaps (in seconds), excluding zero/negative
 * and unusually long service interruptions (>30 min) when active intervals exist.
 */
export function extractRecentServedGaps(tokens: readonly Token[]): number[] {
  const servedMs = tokens
    .filter((t) => t.status === 'served' && t.servedAt !== null)
    .map((t) => Date.parse(t.servedAt as string))
    .filter((ms) => Number.isFinite(ms))
    .sort((a, b) => a - b);

  if (servedMs.length < 2) return [];

  const recent = servedMs.slice(-16); // up to 15 consecutive gaps
  const allGaps: number[] = [];
  for (let i = 1; i < recent.length; i += 1) {
    const prev = recent[i - 1];
    const curr = recent[i];
    if (prev !== undefined && curr !== undefined) {
      const gapSec = (curr - prev) / 1000;
      if (gapSec > 0) allGaps.push(gapSec);
    }
  }

  const normalGaps = allGaps.filter((g) => g <= OUTLIER_MAX_GAP_SEC);
  return normalGaps.length > 0 ? normalGaps : allGaps;
}

function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return CONFIG.DEFAULT_SECONDS_PER_TOKEN;
  if (sorted.length === 1) return sorted[0] ?? CONFIG.DEFAULT_SECONDS_PER_TOKEN;
  const idx = (sorted.length - 1) * p;
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const weight = idx - lo;
  const a = sorted[lo] ?? CONFIG.DEFAULT_SECONDS_PER_TOKEN;
  const b = sorted[hi] ?? a;
  return a + (b - a) * weight;
}

export interface ComputeWalkBackInput {
  queueStatus: QueueStatus;
  serviceStart: string;
  peopleAhead: number;
  tokens: readonly Token[];
  walkingMinutes?: number | null;
  safetyBufferMinutes?: number;
  now?: Date;
}

/**
 * WalkBack Intelligence: computes an uncertainty-aware service window (start..end)
 * and a conservative recommended departure time based on the family's chosen walking distance.
 *
 * - Never pretends to be exact: always returns a range when available.
 * - Uses p25 (faster pace) for window start & departure conservatism so families are NOT told to leave too late.
 * - Uses p75 (slower pace) for window end so variance is communicated honestly.
 * - Hides recommendations when paused, closed, or stale while serving.
 */
export function computeWalkBack(input: ComputeWalkBackInput): WalkBackRecommendation {
  const now = input.now ?? new Date();
  const walkingMinutes = Math.max(0, Math.round(input.walkingMinutes ?? 0));
  const safetyBufferMinutes = Math.max(
    0,
    Math.round(input.safetyBufferMinutes ?? CONFIG.DEFAULT_SAFETY_BUFFER_MINUTES)
  );
  const gaps = extractRecentServedGaps(input.tokens);
  const sampleSize = gaps.length;
  const updatedAt = now.toISOString();

  if (input.queueStatus === 'closed') {
    return {
      serviceWindowStart: null,
      serviceWindowEnd: null,
      serviceWindowLabel: null,
      recommendedDepartureAt: null,
      recommendedDepartureLabel: null,
      walkingMinutes,
      safetyBufferMinutes,
      confidence: 'UNAVAILABLE',
      unavailableReason: 'closed',
      sampleSize,
      updatedAt,
    };
  }

  if (input.queueStatus === 'paused') {
    return {
      serviceWindowStart: null,
      serviceWindowEnd: null,
      serviceWindowLabel: null,
      recommendedDepartureAt: null,
      recommendedDepartureLabel: null,
      walkingMinutes,
      safetyBufferMinutes,
      confidence: 'UNAVAILABLE',
      unavailableReason: 'paused',
      sampleSize,
      updatedAt,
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
        serviceWindowStart: null,
        serviceWindowEnd: null,
        serviceWindowLabel: null,
        recommendedDepartureAt: null,
        recommendedDepartureLabel: null,
        walkingMinutes,
        safetyBufferMinutes,
        confidence: 'UNAVAILABLE',
        unavailableReason: 'stale',
        sampleSize,
        updatedAt,
      };
    }
  }

  const sortedGaps = [...gaps].sort((a, b) => a - b);
  let fastSecPerToken: number;
  let slowSecPerToken: number;
  let confidence: WalkBackConfidence;

  if (sampleSize < MIN_GAPS_FOR_MEDIUM) {
    const base = computeSecondsPerToken(input.tokens);
    // Wide uncertainty band when historical data is insufficient
    fastSecPerToken = Math.max(30, Math.round(base * 0.75));
    slowSecPerToken = Math.round(base * 1.45);
    confidence = 'LOW';
  } else {
    fastSecPerToken = Math.max(30, Math.round(percentile(sortedGaps, 0.25)));
    slowSecPerToken = Math.max(fastSecPerToken + 15, Math.round(percentile(sortedGaps, 0.75)));
    confidence = sampleSize >= MIN_GAPS_FOR_HIGH ? 'HIGH' : 'MEDIUM';
  }

  const ahead = Math.max(0, input.peopleAhead);
  const serviceStartMs = Date.parse(input.serviceStart);
  const baseMs =
    input.queueStatus === 'open' && Number.isFinite(serviceStartMs)
      ? Math.max(now.getTime(), serviceStartMs)
      : now.getTime();

  const rawStart = new Date(baseMs + ahead * fastSecPerToken * 1000);
  const rawEnd = new Date(baseMs + ahead * slowSecPerToken * 1000);
  const roundedStart = roundToFiveMinutes(rawStart);
  const roundedEnd = roundToFiveMinutes(
    new Date(Math.max(rawEnd.getTime(), roundedStart.getTime() + 5 * 60 * 1000))
  );

  // Conservative departure uses the earlier window start minus walking time minus safety buffer
  const leadTimeMs = (walkingMinutes + safetyBufferMinutes) * 60 * 1000;
  const rawDepartureMs = roundedStart.getTime() - leadTimeMs;
  const departureDate = new Date(Math.max(now.getTime(), rawDepartureMs));

  const startLabel = formatClockIst(roundedStart);
  const endLabel = formatClockIst(roundedEnd);
  const depLabel = formatClockIst(departureDate);

  return {
    serviceWindowStart: roundedStart.toISOString(),
    serviceWindowEnd: roundedEnd.toISOString(),
    serviceWindowLabel: `${startLabel} – ${endLabel}`,
    recommendedDepartureAt: departureDate.toISOString(),
    recommendedDepartureLabel: depLabel,
    walkingMinutes,
    safetyBufferMinutes,
    confidence,
    unavailableReason: null,
    sampleSize,
    updatedAt,
  };
}

export interface ShouldSendDepartureAlertInput {
  queueStatus: QueueStatus;
  tokenStatus: string;
  departureAlertedAt?: string | null;
  walkBack: WalkBackRecommendation;
  now?: Date;
}

/**
 * Fires once per token while serving when the recommended departure time has arrived
 * and WalkBack data is available (not paused/stale/closed).
 */
export function shouldSendDepartureAlert(input: ShouldSendDepartureAlertInput): boolean {
  if (input.queueStatus !== 'serving') return false;
  if (input.tokenStatus !== 'waiting') return false;
  if (input.departureAlertedAt) return false;
  if (!input.walkBack.recommendedDepartureAt) return false;
  const now = input.now ?? new Date();
  const depMs = Date.parse(input.walkBack.recommendedDepartureAt);
  if (!Number.isFinite(depMs)) return false;
  return depMs <= now.getTime();
}

export interface DepartureSmsInput {
  lang: Lang;
  tokenNumber: number;
  place: string;
  walkingMinutes: number;
  link: string;
}

export function buildDepartureSms(input: DepartureSmsInput): string {
  const walkTxt =
    input.walkingMinutes > 0
      ? input.lang === 'hi'
        ? ` (~${input.walkingMinutes} min walk)`
        : ` (~${input.walkingMinutes} min walk)`
      : '';
  if (input.lang === 'hi') {
    return `Baari: Token ${input.tokenNumber}, ${input.place}. Aapki baari kareeb hai. Kripya apni jagah se abhi nikal jaayein${walkTxt}. ${input.link}`;
  }
  return `Baari: Token ${input.tokenNumber} at ${input.place}. Your turn is approaching. Leave your waiting location now${walkTxt}. ${input.link}`;
}
