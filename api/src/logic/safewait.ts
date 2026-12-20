import { CONFIG } from '../config.js';
import type { PublicWaitSpot, WaitSpot, WaitSpotStatus } from '../types.js';

export const WAITSPOT_STALE_MS = CONFIG.WAITSPOT_STALE_MINUTES * 60 * 1000;

/**
 * Returns true if the spot's lastVerifiedAt timestamp is missing, invalid,
 * or older than WAITSPOT_STALE_MINUTES (default 30 min).
 */
export function isWaitSpotStale(
  spot: Pick<WaitSpot, 'lastVerifiedAt'>,
  now: Date = new Date()
): boolean {
  const verifiedMs = Date.parse(spot.lastVerifiedAt);
  if (!Number.isFinite(verifiedMs)) return true;
  return now.getTime() - verifiedMs >= WAITSPOT_STALE_MS;
}

/**
 * Evaluates the safe patient-facing status for a WaitSpot.
 * Stale OPEN/FULL readings degrade honestly to UNKNOWN instead of staying OPEN indefinitely.
 * CLOSED remains CLOSED until updated by an operator.
 */
export function evaluateWaitSpotStatus(
  spot: Pick<WaitSpot, 'status' | 'lastVerifiedAt'>,
  now: Date = new Date()
): { isStale: boolean; effectiveStatus: WaitSpotStatus } {
  const stale = isWaitSpotStale(spot, now);
  if (stale && spot.status !== 'CLOSED') {
    return { isStale: true, effectiveStatus: 'UNKNOWN' };
  }
  return { isStale: stale, effectiveStatus: spot.status };
}

export function toPublicWaitSpot(spot: WaitSpot, now: Date = new Date()): PublicWaitSpot {
  const { isStale, effectiveStatus } = evaluateWaitSpotStatus(spot, now);
  return {
    ...spot,
    amenities: [...spot.amenities],
    isStale,
    effectiveStatus,
  };
}
