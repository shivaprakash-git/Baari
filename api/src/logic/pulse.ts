/**
 * Baari Pulse pure domain logic (zero Node imports so web can share types/helpers cleanly).
 */
export type PulseCategory =
  | 'REGISTRATION_OPEN'
  | 'REGISTRATION_DELAYED'
  | 'REGISTRATION_CLOSED'
  | 'QUEUE_MOVING'
  | 'QUEUE_SLOW'
  | 'QUEUE_STOPPED'
  | 'WAITING_AREA_AVAILABLE'
  | 'WAITING_AREA_FULL'
  | 'DEPARTMENT_UNAVAILABLE'
  | 'OTHER';

export type PulseSourceType = 'OFFICIAL' | 'VOLUNTEER_VERIFIED' | 'COMMUNITY';

export type PulseConfidence = 'HIGH' | 'MEDIUM' | 'MIXED' | 'INSUFFICIENT' | 'OUTDATED';

export const PULSE_WINDOW_MS = 15 * 60 * 1000; // 15-minute observation freshness window
export const PULSE_MIN_REPORTS_FOR_SIGNAL = 3;

export interface PulseObservation {
  reportId: string;
  hospitalId: string;
  category: PulseCategory;
  sourceType: PulseSourceType;
  note?: string;
  createdAt: string;
  expiresAt: string;
  clientHash?: string; // HMAC pseudonymous identifier (never raw IP)
  idempotencyKey: string;
  ttl: number;
}

export interface PulseSnapshot {
  hospitalId: string;
  officialStatus: PulseCategory | null;
  officialUpdatedAt: string | null;
  volunteerStatus: PulseCategory | null;
  volunteerUpdatedAt: string | null;
  communitySignal: PulseCategory | 'MIXED' | 'UNKNOWN';
  communityConfidence: PulseConfidence;
  recentObservationCount: number;
  freshnessMinutes: number | null;
  updatedAt: string;
}

/**
 * Aggregates recent observations while keeping OFFICIAL, VOLUNTEER_VERIFIED,
 * and COMMUNITY sources strictly separated (never presenting community noise as official).
 */
export function aggregatePulseSnapshot(
  hospitalId: string,
  observations: readonly PulseObservation[],
  now: Date = new Date()
): PulseSnapshot {
  const nowMs = now.getTime();
  const active = observations.filter((o) => {
    const expMs = Date.parse(o.expiresAt);
    const createdMs = Date.parse(o.createdAt);
    if (!Number.isFinite(createdMs)) return false;
    if (Number.isFinite(expMs) && nowMs >= expMs) return false;
    return nowMs - createdMs <= PULSE_WINDOW_MS;
  });

  const latestOf = (type: PulseSourceType) =>
    active
      .filter((o) => o.sourceType === type)
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0] ?? null;

  const official = latestOf('OFFICIAL');
  const volunteer = latestOf('VOLUNTEER_VERIFIED');
  const community = active.filter((o) => o.sourceType === 'COMMUNITY');

  let communitySignal: PulseCategory | 'MIXED' | 'UNKNOWN' = 'UNKNOWN';
  let communityConfidence: PulseConfidence = 'OUTDATED';

  if (community.length > 0 && community.length < PULSE_MIN_REPORTS_FOR_SIGNAL) {
    communitySignal = 'UNKNOWN';
    communityConfidence = 'INSUFFICIENT';
  } else if (community.length >= PULSE_MIN_REPORTS_FOR_SIGNAL) {
    const counts = new Map<PulseCategory, number>();
    for (const o of community) {
      counts.set(o.category, (counts.get(o.category) ?? 0) + 1);
    }
    const sorted = Array.from(counts.entries()).sort((a, b) => b[1] - a[1]);
    const [topCat, topCount] = sorted[0] ?? ['OTHER' as PulseCategory, 0];
    const ratio = topCount / community.length;
    if (topCount * 3 >= community.length * 2) {
      communitySignal = topCat;
      communityConfidence = community.length >= 5 && ratio >= 0.8 ? 'HIGH' : 'MEDIUM';
    } else {
      communitySignal = 'MIXED';
      communityConfidence = 'MIXED';
    }
  }

  const latestAny = [...active].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  const freshnessMinutes = latestAny
    ? Math.max(0, Math.round((nowMs - Date.parse(latestAny.createdAt)) / 60_000))
    : null;

  return {
    hospitalId,
    officialStatus: official?.category ?? null,
    officialUpdatedAt: official?.createdAt ?? null,
    volunteerStatus: volunteer?.category ?? null,
    volunteerUpdatedAt: volunteer?.createdAt ?? null,
    communitySignal,
    communityConfidence,
    recentObservationCount: active.length,
    freshnessMinutes,
    updatedAt: now.toISOString(),
  };
}
