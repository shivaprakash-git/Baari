import { createHmac } from 'node:crypto';
import {
  aggregatePulseSnapshot,
  type HospitalProfile,
  type PulseObservation,
  type PulseSnapshot,
  type VisitEvent,
  type VisitPassport,
} from './logic/index.js';

export interface QuotaLimits {
  pulseReportsPerMonth: number;
  pulseReportsPerClientPerHour: number;
  passportVisitsPerMonth: number;
  readyDocUploadsPerMonth: number;
  sqsJobsPerMonth: number;
  snsSmsMonthlyLimit: number;
}

export function getQuotaLimitsFromEnv(env: NodeJS.ProcessEnv = process.env): QuotaLimits {
  const num = (k: string, fallback: number) => {
    const v = Number(env[k]);
    return Number.isFinite(v) && v >= 0 ? Math.floor(v) : fallback;
  };
  return {
    pulseReportsPerMonth: num('PULSE_MAX_REPORTS_PER_MONTH', 3000),
    pulseReportsPerClientPerHour: num('PULSE_MAX_REPORTS_PER_CLIENT_PER_HOUR', 3),
    passportVisitsPerMonth: num('PASSPORT_MAX_VISITS_PER_MONTH', 100),
    readyDocUploadsPerMonth: num('READY_MAX_DOCUMENT_UPLOADS_PER_MONTH', 20),
    sqsJobsPerMonth: num('SQS_MAX_PROCESSED_JOBS_PER_MONTH', 10000),
    snsSmsMonthlyLimit: num('SNS_SMS_MONTHLY_LIMIT', 0),
  };
}

/** Pseudonymous HMAC client hash (never stores raw IP addresses). */
export function hashClientIdentifier(raw: string, secret: string): string {
  return createHmac('sha256', secret).update(raw).digest('hex').slice(0, 24);
}

function monthKey(now: Date): string {
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function createSeedHospitals(nowIso = new Date().toISOString()): HospitalProfile[] {
  return [
    {
      hospitalId: 'demo-aiims-delhi',
      name: 'Demo General Hospital — OPD Block (Sample)',
      city: 'New Delhi',
      address: 'Sample Campus Road, Gate 2 (DEMO DATA — not an official listing)',
      contactPhone: undefined,
      operatingHours: 'Mon–Sat · 07:00 AM – 01:00 PM',
      registrationInstructions:
        'Bring a valid photo ID and previous OPD papers if returning. Counter opens at 07:00 AM.',
      departments: [
        {
          departmentId: 'general-opd',
          name: 'General Medicine OPD',
          opdSchedule: 'Mon–Sat · 08:00 AM – 01:00 PM',
          newVisitChecklist: [
            'Government photo ID (Aadhaar / Voter ID)',
            'Water bottle & warm layer for morning wait',
            'List of current medicines (if any)',
            'Small cash / change for registration slip if required',
          ],
          followUpChecklist: [
            'Previous OPD registration slip / card',
            'Last prescription and printed test reports',
            'Government photo ID',
            'Current medicines strip or list',
          ],
          instructions: 'Report to Gate 2 registration counter before 08:00 AM.',
        },
        {
          departmentId: 'ortho-opd',
          name: 'Orthopaedics OPD',
          opdSchedule: 'Mon, Wed, Fri · 08:30 AM – 12:30 PM',
          newVisitChecklist: [
            'Government photo ID',
            'Any prior X-ray films or reports',
            'Warm clothes & seating cloth',
          ],
          followUpChecklist: [
            'Previous Ortho OPD slip',
            'Recent X-ray / MRI reports',
            'Current prescription',
          ],
        },
      ],
      notices: ['DEMO DATA: Replace with verified hospital notices via Content Admin before public rollout.'],
      documents: [],
      sourceType: 'DEMO_DATA',
      publicationStatus: 'PUBLISHED',
      verifiedAt: nowIso,
      validUntil: null,
      version: 1,
      updatedAt: nowIso,
    },
    {
      hospitalId: 'demo-safdarjung',
      name: 'Demo District Civil Hospital (Sample)',
      city: 'Delhi NCR',
      address: 'Sample Civil Lines Road (DEMO DATA — not an official listing)',
      operatingHours: 'Mon–Sat · 07:30 AM – 01:30 PM',
      registrationInstructions:
        'New patients use Counter A. Follow-up patients use Counter B.',
      departments: [
        {
          departmentId: 'paediatrics',
          name: 'Paediatrics OPD',
          opdSchedule: 'Mon–Sat · 08:00 AM – 12:30 PM',
          newVisitChecklist: [
            'Parent / guardian photo ID',
            'Child vaccination / MCP card if available',
            'Warm blanket and drinking water for child',
          ],
          followUpChecklist: [
            'Previous OPD card',
            'Vaccination card & recent prescription',
            'Lab reports (if ordered earlier)',
          ],
        },
      ],
      notices: ['DEMO DATA: Sample checklist for demonstration only.'],
      documents: [],
      sourceType: 'DEMO_DATA',
      publicationStatus: 'PUBLISHED',
      verifiedAt: nowIso,
      validUntil: null,
      version: 1,
      updatedAt: nowIso,
    },
  ];
}

export interface Baari3Store {
  /* Hospitals & Baari Ready */
  listHospitals(): HospitalProfile[];
  getHospital(hospitalId: string): HospitalProfile | null;
  upsertHospital(hospital: HospitalProfile): void;

  /* Baari Pulse */
  submitObservation(obs: PulseObservation): { accepted: boolean; duplicate: boolean };
  listObservations(hospitalId: string): PulseObservation[];
  refreshPulseSnapshot(hospitalId: string, now?: Date): PulseSnapshot;
  getPulseSnapshot(hospitalId: string, now?: Date): PulseSnapshot;
  refreshAllPulseSnapshots(now?: Date): number;

  /* Baari Visit Journey / Passport */
  createVisit(visit: VisitPassport): void;
  getVisit(visitId: string): VisitPassport | null;
  updateVisit(visit: VisitPassport): void;
  appendVisitEvent(event: VisitEvent): void;
  listVisitEvents(visitId: string): VisitEvent[];

  /* Cost-control quotas (server-side atomic counters) */
  consumeMonthlyQuota(metric: string, limit: number, now?: Date): boolean;
  getMonthlyUsage(metric: string, now?: Date): number;
  allowHourlyClientReport(clientHash: string, limit: number, now?: Date): boolean;
}

export function createBaari3InMemoryStore(seedDemo = true): Baari3Store {
  const hospitals = new Map<string, HospitalProfile>();
  const observationsByHospital = new Map<string, PulseObservation[]>();
  const seenObservationKeys = new Set<string>();
  const snapshots = new Map<string, PulseSnapshot>();
  const visits = new Map<string, VisitPassport>();
  const visitEvents = new Map<string, VisitEvent[]>();
  const monthlyCounters = new Map<string, number>();
  const clientHourlyHits = new Map<string, number[]>();

  if (seedDemo) {
    for (const h of createSeedHospitals()) {
      hospitals.set(h.hospitalId, h);
    }
  }

  function isExpiredTtl(ttl: number, nowMs = Date.now()): boolean {
    return ttl <= Math.floor(nowMs / 1000);
  }

  return {
    listHospitals() {
      return Array.from(hospitals.values()).map((h) => ({
        ...h,
        departments: h.departments.map((d) => ({ ...d })),
        notices: [...h.notices],
        documents: h.documents.map((doc) => ({ ...doc })),
      }));
    },

    getHospital(hospitalId) {
      const h = hospitals.get(hospitalId);
      if (!h) return null;
      return {
        ...h,
        departments: h.departments.map((d) => ({ ...d })),
        notices: [...h.notices],
        documents: h.documents.map((doc) => ({ ...doc })),
      };
    },

    upsertHospital(hospital) {
      hospitals.set(hospital.hospitalId, {
        ...hospital,
        departments: hospital.departments.map((d) => ({ ...d })),
        notices: [...hospital.notices],
        documents: hospital.documents.map((doc) => ({ ...doc })),
      });
    },

    submitObservation(obs) {
      if (seenObservationKeys.has(obs.idempotencyKey)) {
        return { accepted: false, duplicate: true };
      }
      seenObservationKeys.add(obs.idempotencyKey);
      const list = observationsByHospital.get(obs.hospitalId) ?? [];
      list.push({ ...obs });
      observationsByHospital.set(obs.hospitalId, list);
      snapshots.set(obs.hospitalId, aggregatePulseSnapshot(obs.hospitalId, list, new Date(obs.createdAt)));
      return { accepted: true, duplicate: false };
    },

    listObservations(hospitalId) {
      const list = observationsByHospital.get(hospitalId) ?? [];
      return list.filter((o) => !isExpiredTtl(o.ttl)).map((o) => ({ ...o }));
    },

    refreshPulseSnapshot(hospitalId, now = new Date()) {
      const list = (observationsByHospital.get(hospitalId) ?? []).filter((o) => !isExpiredTtl(o.ttl, now.getTime()));
      const snap = aggregatePulseSnapshot(hospitalId, list, now);
      snapshots.set(hospitalId, snap);
      return snap;
    },

    getPulseSnapshot(hospitalId, now = new Date()) {
      const list = (observationsByHospital.get(hospitalId) ?? []).filter((o) => !isExpiredTtl(o.ttl, now.getTime()));
      const snap = aggregatePulseSnapshot(hospitalId, list, now);
      snapshots.set(hospitalId, snap);
      return snap;
    },

    refreshAllPulseSnapshots(now = new Date()) {
      let count = 0;
      for (const id of hospitals.keys()) {
        this.refreshPulseSnapshot(id, now);
        count += 1;
      }
      return count;
    },

    createVisit(visit) {
      visits.set(visit.visitId, { ...visit, stageStatuses: { ...visit.stageStatuses } });
    },

    getVisit(visitId) {
      const v = visits.get(visitId);
      if (!v || isExpiredTtl(v.ttl)) return null;
      return { ...v, stageStatuses: { ...v.stageStatuses } };
    },

    updateVisit(visit) {
      visits.set(visit.visitId, { ...visit, stageStatuses: { ...visit.stageStatuses } });
    },

    appendVisitEvent(event) {
      const list = visitEvents.get(event.visitId) ?? [];
      list.push({ ...event });
      visitEvents.set(event.visitId, list);
    },

    listVisitEvents(visitId) {
      return (visitEvents.get(visitId) ?? [])
        .filter((e) => !isExpiredTtl(e.ttl))
        .slice()
        .reverse()
        .map((e) => ({ ...e }));
    },

    consumeMonthlyQuota(metric, limit, now = new Date()) {
      const key = `${metric}:${monthKey(now)}`;
      const current = monthlyCounters.get(key) ?? 0;
      if (current >= limit) return false;
      monthlyCounters.set(key, current + 1);
      return true;
    },

    getMonthlyUsage(metric, now = new Date()) {
      return monthlyCounters.get(`${metric}:${monthKey(now)}`) ?? 0;
    },

    allowHourlyClientReport(clientHash, limit, now = new Date()) {
      const cutoff = now.getTime() - 60 * 60 * 1000;
      const hits = (clientHourlyHits.get(clientHash) ?? []).filter((t) => t > cutoff);
      if (hits.length >= limit) {
        clientHourlyHits.set(clientHash, hits);
        return false;
      }
      hits.push(now.getTime());
      clientHourlyHits.set(clientHash, hits);
      return true;
    },
  };
}
