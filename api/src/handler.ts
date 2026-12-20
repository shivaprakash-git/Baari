import type { APIGatewayProxyEventV2, APIGatewayProxyResultV2 } from 'aws-lambda';
import {
  constantTimeStringEqual,
  createInMemoryRateLimiter,
  hashPin,
  issueOperatorToken,
  resolveSigningSecret,
  verifyOperatorToken,
  verifyPin,
  type RateLimiter,
} from './auth.js';
import { CONFIG } from './config.js';
import { StoreError, type BaariStore } from './db.js';
import {
  advanceVisitStage,
  buildApplicableStages,
  buildDepartureSms,
  buildQueuePausedSms,
  buildQueueResumedSms,
  buildReadyChecklist,
  buildTurnNearSms,
  callNext,
  computeEstimate,
  computeTurnProgress,
  computeWalkBack,
  countWaiting,
  deriveTokenViewState,
  formatColdNightBanner,
  generateJoinKey,
  generateQueueId,
  generateTokenId,
  initStageStatuses,
  markMissedAndCallNext,
  nextServiceStartIso,
  normalizeIndianPhone,
  peopleAhead,
  PULSE_WINDOW_MS,
  recallToken,
  shouldSendDepartureAlert,
  sortWaitingQueue,
  startServing,
  toPublicVisit,
  toPublicWaitSpot,
  ttlFromNow,
  type PulseCategory,
  type VisitStage,
  type VisitType,
} from './logic/index.js';
import { createSmsSenderFromEnv, type SmsSender } from './sms.js';
import {
  getQuotaLimitsFromEnv,
  hashClientIdentifier,
  type Baari3Store,
} from './store3.js';
import { createStore } from './storeFactory.js';
import { createBaari3Store, type AsyncBaari3Store } from './store3Dynamo.js';
import type {
  AlertDeliveryStatus,
  BackupContact,
  Lang,
  OperatorQueue,
  OperatorTokenRow,
  OperatorTokensResponse,
  PauseReason,
  PublicBackupContact,
  PublicQueue,
  PublicToken,
  QueueEvent,
  QueueEventType,
  QueueStatus,
  ShiftHandoverSummary,
  Token,
  TokenView,
  WaitSpot,
  WaitSpotStatus,
  WaitSpotType,
  WaitSpotVerificationSource,
  WarmPlace,
} from './types.js';
import { createOpenMeteoWeatherClient, type WeatherClient } from './weather.js';

export interface AppDeps {
  store: BaariStore;
  store3?: Baari3Store | AsyncBaari3Store;
  sms: SmsSender;
  weather: WeatherClient;
  signingSecret: string;
  allowedOrigins: string[];
  allowLanCors?: boolean;
  publicBaseUrl: string;
  rateLimiter: RateLimiter;
  nowFn?: () => Date;
}

const DEFAULT_ORIGINS = [
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://127.0.0.1:4173',
  'http://localhost:4173',
];

const PRIVATE_IPV4_ORIGIN_RE =
  /^https?:\/\/(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[0-1])\.\d{1,3}\.\d{1,3})(?::\d{1,5})?$/;

function structuredLog(
  level: 'info' | 'warn' | 'error',
  event: string,
  meta: Record<string, unknown> = {}
): void {
  // Never log phone numbers, PINs, joinKeys, or secrets.
  console.log(JSON.stringify({ ts: new Date().toISOString(), level, event, ...meta }));
}

export function isAllowedOrigin(
  requestOrigin: string | undefined,
  allowedOrigins: string[],
  allowLanCors = false
): boolean {
  if (!requestOrigin) return false;
  if (allowedOrigins.includes('*')) return true;
  if (allowedOrigins.includes(requestOrigin)) return true;
  if (requestOrigin.endsWith('.amplifyapp.com')) return true;
  if (allowLanCors && PRIVATE_IPV4_ORIGIN_RE.test(requestOrigin)) return true;
  return false;
}

function resolveCorsOrigin(
  requestOrigin: string | undefined,
  allowedOrigins: string[],
  allowLanCors: boolean
): string | null {
  return isAllowedOrigin(requestOrigin, allowedOrigins, allowLanCors) ? (requestOrigin ?? null) : null;
}

function makeResponse(
  statusCode: number,
  body: unknown,
  corsOrigin: string | null
): APIGatewayProxyResultV2 {
  const headers: Record<string, string> = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  };
  if (corsOrigin) {
    headers['access-control-allow-origin'] = corsOrigin;
    headers['access-control-allow-headers'] = 'Content-Type, Authorization';
    headers['access-control-allow-methods'] = 'GET, POST, OPTIONS';
    headers['vary'] = 'Origin';
  }
  return {
    statusCode,
    headers,
    body: body === null ? '' : JSON.stringify(body),
  };
}

function errResp(
  statusCode: number,
  error: string,
  message: string,
  corsOrigin: string | null
): APIGatewayProxyResultV2 {
  return makeResponse(statusCode, { error, message }, corsOrigin);
}

function parseJsonBody(event: APIGatewayProxyEventV2): Record<string, unknown> | null {
  if (!event.body) return {};
  try {
    const raw = event.isBase64Encoded ? Buffer.from(event.body, 'base64').toString('utf8') : event.body;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function getHeader(event: APIGatewayProxyEventV2, name: string): string | undefined {
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(event.headers ?? {})) {
    if (k.toLowerCase() === lower) return v;
  }
  return undefined;
}

function getBearerToken(event: APIGatewayProxyEventV2): string | null {
  const auth = getHeader(event, 'authorization');
  if (!auth) return null;
  const match = /^Bearer\s+(.+)$/i.exec(auth.trim());
  return match && match[1] ? match[1].trim() : null;
}

function getClientIp(event: APIGatewayProxyEventV2): string {
  return event.requestContext.http.sourceIp || getHeader(event, 'x-forwarded-for') || 'local';
}

function toPublicToken(t: Token): PublicToken {
  const {
    phone: _phone,
    alertDelivery: _alertDelivery,
    backupContacts: _backupContacts,
    ...pub
  } = t;
  void _phone;
  void _alertDelivery;
  void _backupContacts;
  return pub;
}

function toPublicBackupContacts(contacts?: readonly BackupContact[]): PublicBackupContact[] {
  if (!contacts || contacts.length === 0) return [];
  return contacts.map((c) => ({
    contactId: c.contactId,
    label: c.label,
    last4: c.phone.slice(-4),
    lang: c.lang,
    consentedAt: c.consentedAt,
    revokedAt: c.revokedAt ?? null,
  }));
}

function getActiveRecipients(t: Token): Array<{ phone: string; lang: Lang }> {
  const list: Array<{ phone: string; lang: Lang }> = [];
  const seen = new Set<string>();
  if (t.phone) {
    list.push({ phone: t.phone, lang: t.lang });
    seen.add(t.phone);
  }
  for (const c of t.backupContacts ?? []) {
    if (!c.revokedAt && c.phone && !seen.has(c.phone)) {
      list.push({ phone: c.phone, lang: c.lang });
      seen.add(c.phone);
    }
  }
  return list;
}

function makeEvent(params: {
  queueId: string;
  tokenId?: string | null;
  eventType: QueueEventType;
  actorType: 'operator' | 'patient' | 'system';
  actorId?: string | null;
  now: Date;
  previousState?: string | null;
  newState?: string | null;
  metadata?: Record<string, string | number | boolean | null>;
  idempotencyKey?: string | null;
}): QueueEvent {
  return {
    eventId: generateTokenId(),
    queueId: params.queueId,
    tokenId: params.tokenId ?? null,
    eventType: params.eventType,
    actorType: params.actorType,
    actorId: params.actorId ?? null,
    timestamp: params.now.toISOString(),
    previousState: params.previousState ?? null,
    newState: params.newState ?? null,
    metadata: params.metadata,
    idempotencyKey: params.idempotencyKey ?? null,
    ttl: ttlFromNow(params.now),
  };
}

const VALID_WAITSPOT_STATUSES = new Set<WaitSpotStatus>(['OPEN', 'FULL', 'CLOSED', 'UNKNOWN']);
const VALID_WAITSPOT_TYPES = new Set<WaitSpotType>([
  'WAITING_HALL',
  'NIGHT_SHELTER',
  'COVERED_AREA',
  'OTHER',
]);
const VALID_WAITSPOT_SOURCES = new Set<WaitSpotVerificationSource>([
  'FACILITY_VERIFIED',
  'OPERATOR_REPORTED',
  'DEMO_DATA',
]);
const VALID_PAUSE_REASONS = new Set<PauseReason>([
  'STAFF_BREAK',
  'COUNTER_DELAY',
  'SYSTEM_ISSUE',
  'WEATHER',
  'OTHER',
]);

function toPublicQueue(
  q: {
    queueId: string;
    name: string;
    status: QueueStatus;
    nowServing: number;
    serviceStart: string;
    coldNight: boolean;
    coldLowC: number | null;
    places: WarmPlace[];
    graceMinutes?: number;
    pauseReason?: PauseReason | null;
    pauseMessage?: string | null;
    expectedResumeAt?: string | null;
    pauseNotes?: string | null;
    pausedAt?: string | null;
    resumedAt?: string | null;
  },
  tokens: readonly Token[]
): PublicQueue {
  return {
    queueId: q.queueId,
    name: q.name,
    status: q.status,
    nowServing: q.nowServing,
    waitingCount: countWaiting(tokens),
    serviceStart: q.serviceStart,
    coldNight: q.coldNight,
    coldLowC: q.coldLowC,
    places: q.places,
    graceMinutes: q.graceMinutes ?? CONFIG.ARRIVAL_GRACE_MINUTES,
    pauseReason: q.pauseReason ?? null,
    pauseMessage: q.pauseMessage ?? null,
    expectedResumeAt: q.expectedResumeAt ?? null,
    pauseNotes: q.pauseNotes ?? null,
    pausedAt: q.pausedAt ?? null,
    resumedAt: q.resumedAt ?? null,
  };
}

function validateWarmPlaces(raw: unknown): WarmPlace[] | null {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) return null;
  const out: WarmPlace[] = [];
  for (const item of raw.slice(0, 5)) {
    if (!item || typeof item !== 'object') return null;
    const rec = item as Record<string, unknown>;
    if (typeof rec.name !== 'string' || rec.name.trim().length === 0) return null;
    if (
      typeof rec.walkingMinutes !== 'number' ||
      !Number.isFinite(rec.walkingMinutes) ||
      rec.walkingMinutes < 0
    ) {
      return null;
    }
    out.push({
      name: rec.name.trim().slice(0, 80),
      walkingMinutes: Math.max(1, Math.round(rec.walkingMinutes)),
      note:
        typeof rec.note === 'string' && rec.note.trim().length > 0
          ? rec.note.trim().slice(0, 140)
          : undefined,
    });
  }
  return out;
}

function parseLang(raw: unknown): Lang {
  return raw === 'hi' ? 'hi' : 'en';
}

function resolveAlertDelivery(t: Token): AlertDeliveryStatus {
  if (t.alertDelivery && t.alertDelivery !== 'pending') return t.alertDelivery;
  if (!t.phone) return 'no_phone';
  return t.alertedAt ? 'sent' : 'pending';
}

async function dispatchAlertsBestEffort(
  deps: AppDeps,
  queueId: string,
  placeName: string,
  alertedTokens: readonly Token[],
  allTokensAfter: readonly Token[],
  nowIso: string
): Promise<string[]> {
  const claimedIds: string[] = [];
  for (const tok of alertedTokens) {
    const claimed = await deps.store.claimTokenAlert(queueId, tok.number, nowIso);
    if (!claimed) continue;
    claimedIds.push(tok.tokenId);
    const recipients = getActiveRecipients(tok);
    if (recipients.length === 0) {
      await deps.store.recordTokenAlertDelivery(queueId, tok.number, 'no_phone');
      continue;
    }
    const ahead = peopleAhead(allTokensAfter, tok.tokenId);
    const link = `${deps.publicBaseUrl.replace(/\/$/, '')}/t/${tok.tokenId}`;
    let anySent = false;
    let anyFailed = false;
    for (const r of recipients) {
      const smsBody = buildTurnNearSms({
        lang: r.lang,
        tokenNumber: tok.number,
        place: placeName,
        peopleAhead: ahead,
        link,
      });
      try {
        await deps.sms.send({ to: r.phone, body: smsBody });
        anySent = true;
      } catch (err) {
        anyFailed = true;
        structuredLog('warn', 'sms_send_failed', {
          queueId,
          tokenNumber: tok.number,
          reason: err instanceof Error ? err.message : 'unknown',
        });
      }
    }
    await deps.store.recordTokenAlertDelivery(
      queueId,
      tok.number,
      anySent ? 'sent' : anyFailed ? 'failed' : 'no_phone'
    );
  }
  return claimedIds;
}

export function createAppHandler(deps: AppDeps) {
  const nowFn = deps.nowFn ?? (() => new Date());
  const allowLanCors = Boolean(deps.allowLanCors);
  const store3 = deps.store3 ?? createBaari3Store();
  const VALID_PULSE_CATS = new Set<PulseCategory>([
    'REGISTRATION_OPEN',
    'REGISTRATION_DELAYED',
    'REGISTRATION_CLOSED',
    'QUEUE_MOVING',
    'QUEUE_SLOW',
    'QUEUE_STOPPED',
    'WAITING_AREA_AVAILABLE',
    'WAITING_AREA_FULL',
    'DEPARTMENT_UNAVAILABLE',
    'OTHER',
  ]);
  const VALID_VISIT_STAGES = new Set<VisitStage>([
    'REGISTRATION',
    'CONSULTATION',
    'LAB',
    'RESULTS',
    'PHARMACY',
    'COMPLETED',
  ]);

  function requireOperator(event: APIGatewayProxyEventV2, queueId: string): boolean {
    const bearer = getBearerToken(event);
    if (!bearer) return false;
    return verifyOperatorToken(bearer, deps.signingSecret, queueId, nowFn().getTime()) !== null;
  }

  return async function handle(event: APIGatewayProxyEventV2): Promise<APIGatewayProxyResultV2> {
    const method = (event.requestContext.http.method || 'GET').toUpperCase();
    const rawPath = event.rawPath || '/';
    const path = rawPath.length > 1 ? rawPath.replace(/\/+$/, '') : rawPath;
    const reqOrigin = getHeader(event, 'origin');
    const corsOrigin = resolveCorsOrigin(reqOrigin, deps.allowedOrigins, allowLanCors);

    if (method === 'OPTIONS') {
      return makeResponse(204, null, corsOrigin);
    }

    if (method === 'GET' && (path === '/' || path === '/health')) {
      return makeResponse(
        200,
        {
          ok: true,
          service: 'baari-api',
          version: '3.0.0',
          appUrl: deps.publicBaseUrl,
          smsEnabled: process.env.SMS_ENABLED === 'true',
          config: {
            alertWindow: CONFIG.ALERT_WINDOW,
            defaultSecondsPerToken: CONFIG.DEFAULT_SECONDS_PER_TOKEN,
            coldThresholdC: CONFIG.COLD_THRESHOLD_C,
            ttlHours: CONFIG.TTL_HOURS,
            pollTokenMs: CONFIG.POLL_TOKEN_MS,
            pollOperatorMs: CONFIG.POLL_OPERATOR_MS,
          },
        },
        corsOrigin
      );
    }

    // ── Baari 3.0 Routes: Pulse, Ready, Visit Journey (Passport), Quotas ──
    try {
      const limits = getQuotaLimitsFromEnv();

      if (method === 'GET' && path === '/quota-status') {
        const now = nowFn();
        return makeResponse(
          200,
          {
            pulseReports: { used: await store3.getMonthlyUsage('pulse_reports', now), limit: limits.pulseReportsPerMonth },
            passportVisits: { used: await store3.getMonthlyUsage('passport_visits', now), limit: limits.passportVisitsPerMonth },
            readyDocUploads: { used: await store3.getMonthlyUsage('ready_uploads', now), limit: limits.readyDocUploadsPerMonth },
            smsEnabled: process.env.SMS_ENABLED === 'true',
            smsMonthlyLimit: limits.snsSmsMonthlyLimit,
          },
          corsOrigin
        );
      }

      if (method === 'GET' && path === '/hospitals') {
        const now = nowFn();
        const hospitals = await Promise.all((await store3.listHospitals()).map(async (h) => ({
          hospitalId: h.hospitalId,
          name: h.name,
          city: h.city,
          address: h.address,
          operatingHours: h.operatingHours,
          sourceType: h.sourceType,
          publicationStatus: h.publicationStatus,
          departments: h.departments.map((d) => ({
            departmentId: d.departmentId,
            name: d.name,
            opdSchedule: d.opdSchedule,
          })),
          pulse: await store3.getPulseSnapshot(h.hospitalId, now),
        })));
        return makeResponse(200, { hospitals }, corsOrigin);
      }

      const hospMatch = /^\/hospitals\/([A-Za-z0-9_-]{2,40})(\/.+)?$/.exec(path);
      if (hospMatch && hospMatch[1]) {
        const hospitalId = hospMatch[1];
        const sub = hospMatch[2] || '';
        const hospital = await store3.getHospital(hospitalId);
        if (!hospital) return errResp(404, 'NOT_FOUND', 'Hospital not found.', corsOrigin);

        if (method === 'GET' && sub === '/pulse') {
          const snapshot = await store3.getPulseSnapshot(hospitalId, nowFn());
          return makeResponse(
            200,
            {
              hospital: {
                hospitalId: hospital.hospitalId,
                name: hospital.name,
                city: hospital.city,
                sourceType: hospital.sourceType,
              },
              pulse: snapshot,
            },
            corsOrigin
          );
        }

        if (method === 'POST' && sub === '/pulse/reports') {
          const body = parseJsonBody(event);
          if (!body) return errResp(400, 'BAD_JSON', 'Request body must be valid JSON.', corsOrigin);
          const category = typeof body.category === 'string' ? body.category.trim() : '';
          if (!VALID_PULSE_CATS.has(category as PulseCategory)) {
            return errResp(400, 'BAD_CATEGORY', 'Invalid pulse report category.', corsOrigin);
          }

          const now = nowFn();
          const clientHash = hashClientIdentifier(getClientIp(event), deps.signingSecret);
          if (!await store3.allowHourlyClientReport(clientHash, limits.pulseReportsPerClientPerHour, now)) {
            return errResp(429, 'RATE_LIMITED', 'Hourly report limit reached. Please try again later.', corsOrigin);
          }
          if (!await store3.consumeMonthlyQuota('pulse_reports', limits.pulseReportsPerMonth, now)) {
            return errResp(429, 'QUOTA_EXCEEDED', 'Monthly Pulse report quota reached.', corsOrigin);
          }

          const idempotencyKey =
            typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim().length > 0
              ? body.idempotencyKey.trim().slice(0, 64)
              : `${clientHash}:${hospitalId}:${category}:${Math.floor(now.getTime() / (5 * 60_000))}`;

          const obs = {
            reportId: generateTokenId(),
            hospitalId,
            category: category as PulseCategory,
            sourceType: 'COMMUNITY' as const,
            note: typeof body.note === 'string' ? body.note.trim().slice(0, 120) : undefined,
            createdAt: now.toISOString(),
            expiresAt: new Date(now.getTime() + PULSE_WINDOW_MS).toISOString(),
            clientHash,
            idempotencyKey,
            ttl: ttlFromNow(now),
          };
          const res = await store3.submitObservation(obs);
          const snapshot = await store3.getPulseSnapshot(hospitalId, now);
          return makeResponse(
            res.duplicate ? 200 : 202,
            { accepted: res.accepted, duplicate: res.duplicate, pulse: snapshot },
            corsOrigin
          );
        }

        if (method === 'GET' && sub === '/ready') {
          const qs = new URLSearchParams(event.rawQueryString || '');
          const departmentId = qs.get('departmentId') || hospital.departments[0]?.departmentId || '';
          const visitType: VisitType = qs.get('visitType') === 'FOLLOW_UP' ? 'FOLLOW_UP' : 'NEW';
          const visitDate = qs.get('visitDate') || nowFn().toISOString().slice(0, 10);
          const checklist = buildReadyChecklist({
            hospital,
            departmentId,
            visitType,
            visitDate,
            now: nowFn(),
          });
          if (!checklist) {
            return errResp(404, 'DEPARTMENT_NOT_FOUND', 'Department not found for this hospital.', corsOrigin);
          }
          return makeResponse(200, { checklist }, corsOrigin);
        }
      }

      if (method === 'POST' && path === '/visits') {
        const body = parseJsonBody(event);
        if (!body) return errResp(400, 'BAD_JSON', 'Request body must be valid JSON.', corsOrigin);
        const hospitalId = typeof body.hospitalId === 'string' ? body.hospitalId.trim() : '';
        const hospital = await store3.getHospital(hospitalId);
        if (!hospital) return errResp(404, 'NOT_FOUND', 'Hospital not found.', corsOrigin);

        const now = nowFn();
        if (!await store3.consumeMonthlyQuota('passport_visits', limits.passportVisitsPerMonth, now)) {
          return errResp(429, 'QUOTA_EXCEEDED', 'Monthly Visit Passport limit reached.', corsOrigin);
        }

        const visitId = generateTokenId();
        const applicableStages = buildApplicableStages({
          needsLab: Boolean(body.needsLab),
          needsResults: Boolean(body.needsResults),
          needsPharmacy: Boolean(body.needsPharmacy),
        });
        const visit = {
          visitId,
          hospitalId: hospital.hospitalId,
          hospitalName: hospital.name,
          visitDate:
            typeof body.visitDate === 'string' && body.visitDate.trim()
              ? body.visitDate.trim().slice(0, 16)
              : now.toISOString().slice(0, 10),
          visitType: (body.visitType === 'FOLLOW_UP' ? 'FOLLOW_UP' : 'NEW') as VisitType,
          currentStage: applicableStages[0] ?? ('REGISTRATION' as VisitStage),
          applicableStages,
          stageStatuses: initStageStatuses(applicableStages),
          transitionCount: 0,
          workflowExecutionArn: null,
          workflowStatus: 'RUNNING' as const,
          pendingTaskToken: null,
          createdAt: now.toISOString(),
          updatedAt: now.toISOString(),
          expiresAt: new Date(now.getTime() + CONFIG.TTL_HOURS * 3600 * 1000).toISOString(),
          ttl: ttlFromNow(now),
        };
        await store3.createVisit(visit);
        await store3.appendVisitEvent({
          eventId: generateTokenId(),
          visitId,
          eventType: 'VISIT_CREATED',
          stage: visit.currentStage,
          actorType: 'patient',
          timestamp: now.toISOString(),
          ttl: ttlFromNow(now),
        });
        return makeResponse(201, { visit: toPublicVisit(visit) }, corsOrigin);
      }

      const visitMatch = /^\/visits\/([A-Za-z0-9_-]{4,24})(\/stages\/([A-Z_]+)\/complete)?$/.exec(path);
      if (visitMatch && visitMatch[1]) {
        const visitId = visitMatch[1];
        const visit = await store3.getVisit(visitId);
        if (!visit) return errResp(404, 'NOT_FOUND', 'Visit Passport not found.', corsOrigin);

        if (method === 'GET' && !visitMatch[2]) {
          return makeResponse(
            200,
            { visit: toPublicVisit(visit), events: await store3.listVisitEvents(visitId) },
            corsOrigin
          );
        }

        if (method === 'POST' && visitMatch[3]) {
          const stageRaw = visitMatch[3];
          if (!VALID_VISIT_STAGES.has(stageRaw as VisitStage)) {
            return errResp(400, 'BAD_STAGE', 'Invalid visit stage.', corsOrigin);
          }
          const now = nowFn();
          const res = advanceVisitStage(visit, stageRaw as VisitStage, now);
          if (!res.ok) {
            return errResp(409, res.error, res.message, corsOrigin);
          }
          await store3.updateVisit(res.next);
          await store3.appendVisitEvent({
            eventId: generateTokenId(),
            visitId,
            eventType: 'STAGE_COMPLETED',
            stage: stageRaw as VisitStage,
            actorType: 'patient',
            timestamp: now.toISOString(),
            ttl: ttlFromNow(now),
          });
          return makeResponse(
            200,
            { visit: toPublicVisit(res.next), events: await store3.listVisitEvents(visitId) },
            corsOrigin
          );
        }
      }
    } catch {
      return errResp(500, 'INTERNAL_ERROR', 'Something went wrong.', corsOrigin);
    }

    try {
      // 1. POST /queues
      if (method === 'POST' && path === '/queues') {
        const body = parseJsonBody(event);
        if (!body) return errResp(400, 'BAD_JSON', 'Request body must be valid JSON.', corsOrigin);

        const name = typeof body.name === 'string' ? body.name.trim() : '';
        const serviceStartRaw = typeof body.serviceStart === 'string' ? body.serviceStart.trim() : '';
        const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
        if (name.length < 2 || name.length > 120) {
          return errResp(400, 'BAD_NAME', 'Place name must be 2–120 characters.', corsOrigin);
        }
        if (!serviceStartRaw) {
          return errResp(400, 'BAD_SERVICE_START', 'Serving start time is required.', corsOrigin);
        }
        if (!/^\d{4}$/.test(pin)) {
          return errResp(400, 'BAD_PIN', 'PIN must be exactly 4 digits.', corsOrigin);
        }

        let operatorPhone: string | undefined;
        if (typeof body.operatorPhone === 'string' && body.operatorPhone.trim().length > 0) {
          const norm = normalizeIndianPhone(body.operatorPhone);
          if (!norm) {
            return errResp(400, 'BAD_PHONE', 'Enter a valid 10-digit Indian mobile number.', corsOrigin);
          }
          operatorPhone = norm;
        }

        const lat = typeof body.lat === 'number' && Number.isFinite(body.lat) ? body.lat : undefined;
        const lon = typeof body.lon === 'number' && Number.isFinite(body.lon) ? body.lon : undefined;
        const places = validateWarmPlaces(body.places);
        if (places === null) {
          return errResp(
            400,
            'BAD_PLACES',
            'Warm places must be an array of up to 5 items with name and walkingMinutes.',
            corsOrigin
          );
        }

        const now = nowFn();
        const queueId = generateQueueId();
        const joinKey = generateJoinKey();
        const queue = {
          queueId,
          name,
          serviceStart: nextServiceStartIso(serviceStartRaw, now),
          status: 'open' as QueueStatus,
          joinKey,
          pinHash: hashPin(pin),
          nextNumber: 1,
          nowServing: 0,
          version: 1,
          operatorPhone,
          lat,
          lon,
          coldNight: false,
          coldLowC: null,
          places,
          createdAt: now.toISOString(),
          ttl: ttlFromNow(now),
          coldOperatorAlertedAt: null,
        };

        await deps.store.createQueue(queue);
        await deps.store.appendEvent(
          makeEvent({
            queueId,
            eventType: 'QUEUE_CREATED',
            actorType: 'operator',
            now,
            newState: 'open',
            idempotencyKey: `queue_created:${queueId}`,
          })
        );
        const operatorToken = issueOperatorToken(queueId, deps.signingSecret, now.getTime());
        structuredLog('info', 'queue_created', {
          queueId,
          hasLocation: lat !== undefined && lon !== undefined,
        });

        return makeResponse(
          201,
          {
            queueId,
            joinKey,
            operatorToken,
            queue: toPublicQueue(queue, []),
          },
          corsOrigin
        );
      }

      // Route matcher for /queues/{id}[/...]
      const qMatch = /^\/queues\/([A-Za-z0-9_-]{4,20})(\/.+)?$/.exec(path);
      if (qMatch && qMatch[1]) {
        const queueId = qMatch[1];
        const sub = qMatch[2] || '';

        // 2. POST /queues/{id}/login
        if (method === 'POST' && sub === '/login') {
          const ip = getClientIp(event);
          if (!deps.rateLimiter.allow(`login:${ip}:${queueId}`, 5, 2 * 60_000, nowFn().getTime())) {
            return errResp(429, 'LOCKED_OUT', 'Too many login attempts. Please wait 2 minutes.', corsOrigin);
          }

          const body = parseJsonBody(event);
          if (!body) return errResp(400, 'BAD_JSON', 'Request body must be valid JSON.', corsOrigin);
          const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
          if (!/^\d{4}$/.test(pin)) {
            return errResp(400, 'BAD_PIN', 'PIN must be exactly 4 digits.', corsOrigin);
          }

          const q = await deps.store.getQueue(queueId);
          if (!q) return errResp(404, 'NOT_FOUND', 'Queue not found.', corsOrigin);
          if (!verifyPin(pin, q.pinHash)) {
            return errResp(401, 'BAD_PIN', 'Incorrect PIN.', corsOrigin);
          }

          const operatorToken = issueOperatorToken(queueId, deps.signingSecret, nowFn().getTime());
          structuredLog('info', 'operator_login', { queueId });
          return makeResponse(200, { operatorToken, joinKey: q.joinKey }, corsOrigin);
        }

        // 3. GET /queues/{id} (public summary; adds operator fields ONLY with valid operator bearer)
        if (method === 'GET' && sub === '') {
          const q = await deps.store.getQueue(queueId);
          if (!q) return errResp(404, 'NOT_FOUND', 'Queue not found.', corsOrigin);
          const tokens = await deps.store.listQueueTokens(queueId);
          const pub = toPublicQueue(q, tokens);

          if (requireOperator(event, queueId)) {
            const waitingOrdered = sortWaitingQueue(tokens).map((t) => ({
              number: t.number,
              name: t.name,
              recalled: t.recalled,
              issuedBy: t.issuedBy,
            }));
            const missedNumbers = tokens
              .filter((t) => t.status === 'missed')
              .map((t) => t.number)
              .sort((a, b) => a - b);
            const opView: OperatorQueue = {
              ...pub,
              version: q.version,
              joinKey: q.joinKey,
              nextNumber: q.nextNumber,
              servedCount: tokens.filter((t) => t.status === 'served').length,
              missedNumbers,
              waitingTokens: waitingOrdered,
              updatedAt: nowFn().toISOString(),
            };
            return makeResponse(200, opView, corsOrigin);
          }

          // Public response NEVER includes phone, pinHash, or joinKey.
          return makeResponse(200, pub, corsOrigin);
        }

        // 3b. GET /queues/{id}/tokens (OPERATOR-ONLY: includes phone & alertDelivery for Contact & Alerts)
        if (method === 'GET' && sub === '/tokens') {
          if (!requireOperator(event, queueId)) {
            return errResp(401, 'UNAUTHORIZED', 'Valid operator token required.', corsOrigin);
          }
          const q = await deps.store.getQueue(queueId);
          if (!q) return errResp(404, 'NOT_FOUND', 'Queue not found.', corsOrigin);
          const tokens = await deps.store.listQueueTokens(queueId);
          const rows: OperatorTokenRow[] = tokens.map((t) => ({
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
            alertDelivery: resolveAlertDelivery(t),
            acknowledgedAt: t.acknowledgedAt ?? null,
            arrivedAt: t.arrivedAt ?? null,
            graceExpiresAt: t.graceExpiresAt ?? null,
            selectedSpotId: t.selectedSpotId ?? null,
            selectedWalkingMinutes: t.selectedWalkingMinutes ?? null,
            departureAlertedAt: t.departureAlertedAt ?? null,
            backupContactCount: (t.backupContacts ?? []).filter((c) => !c.revokedAt).length,
          }));
          const payload: OperatorTokensResponse = {
            queueId: q.queueId,
            placeName: q.name,
            tokens: rows,
          };
          return makeResponse(200, payload, corsOrigin);
        }

        // 3c. GET /queues/{id}/events (OPERATOR-ONLY append-only audit log)
        if (method === 'GET' && sub === '/events') {
          if (!requireOperator(event, queueId)) {
            return errResp(401, 'UNAUTHORIZED', 'Valid operator token required.', corsOrigin);
          }
          const q = await deps.store.getQueue(queueId);
          if (!q) return errResp(404, 'NOT_FOUND', 'Queue not found.', corsOrigin);
          const events = await deps.store.listQueueEvents(queueId, 50);
          return makeResponse(200, { queueId, events }, corsOrigin);
        }

        // 3d. GET /queues/{id}/handover (OPERATOR-ONLY shift handover summary)
        if (method === 'GET' && sub === '/handover') {
          if (!requireOperator(event, queueId)) {
            return errResp(401, 'UNAUTHORIZED', 'Valid operator token required.', corsOrigin);
          }
          const q = await deps.store.getQueue(queueId);
          if (!q) return errResp(404, 'NOT_FOUND', 'Queue not found.', corsOrigin);
          const tokens = await deps.store.listQueueTokens(queueId);
          const events = await deps.store.listQueueEvents(queueId, 20);
          const summary: ShiftHandoverSummary = {
            queueId: q.queueId,
            status: q.status,
            nowServing: q.nowServing,
            waitingCount: countWaiting(tokens),
            missedCount: tokens.filter((t) => t.status === 'missed').length,
            servedCount: tokens.filter((t) => t.status === 'served').length,
            pauseReason: q.pauseReason ?? null,
            expectedResumeAt: q.expectedResumeAt ?? null,
            recentEvents: events,
            generatedAt: nowFn().toISOString(),
          };
          return makeResponse(200, summary, corsOrigin);
        }

        // 3e. SafeWait WaitSpots routes: GET (public), POST/PATCH/DELETE (operator-only)
        if (method === 'GET' && sub === '/waitspots') {
          const q = await deps.store.getQueue(queueId);
          if (!q) return errResp(404, 'NOT_FOUND', 'Queue not found.', corsOrigin);
          const spots = await deps.store.listWaitSpots(queueId);
          const now = nowFn();
          return makeResponse(
            200,
            { queueId, waitSpots: spots.map((s) => toPublicWaitSpot(s, now)) },
            corsOrigin
          );
        }

        if (method === 'POST' && sub === '/waitspots') {
          if (!requireOperator(event, queueId)) {
            return errResp(401, 'UNAUTHORIZED', 'Valid operator token required.', corsOrigin);
          }
          const q = await deps.store.getQueue(queueId);
          if (!q) return errResp(404, 'NOT_FOUND', 'Queue not found.', corsOrigin);
          const body = parseJsonBody(event);
          if (!body) return errResp(400, 'BAD_JSON', 'Request body must be valid JSON.', corsOrigin);

          const name = typeof body.name === 'string' ? body.name.trim().slice(0, 80) : '';
          if (name.length < 2) {
            return errResp(400, 'BAD_NAME', 'Waiting location name must be at least 2 characters.', corsOrigin);
          }
          const walkMin = Number(body.walkingMinutes);
          if (!Number.isFinite(walkMin) || walkMin < 0 || walkMin > 120) {
            return errResp(400, 'BAD_WALK_MIN', 'Walking minutes must be between 0 and 120.', corsOrigin);
          }
          const spotType = (typeof body.type === 'string' && VALID_WAITSPOT_TYPES.has(body.type as WaitSpotType)
            ? body.type
            : 'WAITING_HALL') as WaitSpotType;
          const status = (typeof body.status === 'string' && VALID_WAITSPOT_STATUSES.has(body.status as WaitSpotStatus)
            ? body.status
            : 'OPEN') as WaitSpotStatus;
          const verificationSource = (typeof body.verificationSource === 'string' &&
          VALID_WAITSPOT_SOURCES.has(body.verificationSource as WaitSpotVerificationSource)
            ? body.verificationSource
            : 'OPERATOR_REPORTED') as WaitSpotVerificationSource;
          const amenities = Array.isArray(body.amenities)
            ? body.amenities
                .filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
                .map((a) => a.trim().slice(0, 40))
                .slice(0, 10)
            : [];
          const capacity =
            typeof body.capacity === 'number' && Number.isFinite(body.capacity) && body.capacity >= 0
              ? Math.round(body.capacity)
              : null;
          const availableSlots =
            typeof body.availableSlots === 'number' &&
            Number.isFinite(body.availableSlots) &&
            body.availableSlots >= 0
              ? Math.round(body.availableSlots)
              : null;

          const existingSpots = await deps.store.listWaitSpots(queueId);
          const spotId =
            typeof body.spotId === 'string' && /^[A-Za-z0-9_-]{3,20}$/.test(body.spotId.trim())
              ? body.spotId.trim()
              : generateTokenId();
          const existing = existingSpots.find((s) => s.spotId === spotId);
          if (!existing && existingSpots.length >= CONFIG.MAX_WAIT_SPOTS) {
            return errResp(
              400,
              'MAX_WAIT_SPOTS',
              `Maximum ${CONFIG.MAX_WAIT_SPOTS} waiting locations per queue.`,
              corsOrigin
            );
          }

          const now = nowFn();
          const spot: WaitSpot = {
            spotId,
            queueId,
            name,
            type: spotType,
            walkingMinutes: Math.round(walkMin),
            amenities,
            capacity,
            availableSlots,
            status,
            lastVerifiedAt: now.toISOString(),
            verificationSource,
            notes:
              typeof body.notes === 'string' && body.notes.trim().length > 0
                ? body.notes.trim().slice(0, 160)
                : undefined,
            ttl: ttlFromNow(now),
          };
          await deps.store.upsertWaitSpot(spot);
          await deps.store.appendEvent(
            makeEvent({
              queueId,
              eventType: 'WAITSPOT_STATUS_CHANGED',
              actorType: 'operator',
              now,
              previousState: existing?.status ?? null,
              newState: spot.status,
              metadata: { spotId: spot.spotId, availableSlots: spot.availableSlots ?? null },
            })
          );
          return makeResponse(201, { waitSpot: toPublicWaitSpot(spot, now) }, corsOrigin);
        }

        const wsMatch = /^\/waitspots\/([A-Za-z0-9_-]{3,20})$/.exec(sub);
        if (wsMatch && wsMatch[1]) {
          const spotId = wsMatch[1];
          if (method === 'PATCH') {
            if (!requireOperator(event, queueId)) {
              return errResp(401, 'UNAUTHORIZED', 'Valid operator token required.', corsOrigin);
            }
            const existing = await deps.store.getWaitSpot(queueId, spotId);
            if (!existing) return errResp(404, 'NOT_FOUND', 'Waiting location not found.', corsOrigin);
            const body = parseJsonBody(event);
            if (!body) return errResp(400, 'BAD_JSON', 'Request body must be valid JSON.', corsOrigin);

            const now = nowFn();
            const updated: WaitSpot = {
              ...existing,
              name:
                typeof body.name === 'string' && body.name.trim().length >= 2
                  ? body.name.trim().slice(0, 80)
                  : existing.name,
              type:
                typeof body.type === 'string' && VALID_WAITSPOT_TYPES.has(body.type as WaitSpotType)
                  ? (body.type as WaitSpotType)
                  : existing.type,
              walkingMinutes:
                typeof body.walkingMinutes === 'number' &&
                Number.isFinite(body.walkingMinutes) &&
                body.walkingMinutes >= 0
                  ? Math.round(body.walkingMinutes)
                  : existing.walkingMinutes,
              amenities: Array.isArray(body.amenities)
                ? body.amenities
                    .filter((a): a is string => typeof a === 'string' && a.trim().length > 0)
                    .map((a) => a.trim().slice(0, 40))
                    .slice(0, 10)
                : existing.amenities,
              capacity:
                body.capacity === null
                  ? null
                  : typeof body.capacity === 'number' && Number.isFinite(body.capacity) && body.capacity >= 0
                    ? Math.round(body.capacity)
                    : existing.capacity,
              availableSlots:
                body.availableSlots === null
                  ? null
                  : typeof body.availableSlots === 'number' &&
                      Number.isFinite(body.availableSlots) &&
                      body.availableSlots >= 0
                    ? Math.round(body.availableSlots)
                    : existing.availableSlots,
              status:
                typeof body.status === 'string' &&
                VALID_WAITSPOT_STATUSES.has(body.status as WaitSpotStatus)
                  ? (body.status as WaitSpotStatus)
                  : existing.status,
              verificationSource:
                typeof body.verificationSource === 'string' &&
                VALID_WAITSPOT_SOURCES.has(body.verificationSource as WaitSpotVerificationSource)
                  ? (body.verificationSource as WaitSpotVerificationSource)
                  : existing.verificationSource,
              notes:
                body.notes === null
                  ? undefined
                  : typeof body.notes === 'string'
                    ? body.notes.trim().slice(0, 160) || undefined
                    : existing.notes,
              lastVerifiedAt: now.toISOString(),
            };
            await deps.store.upsertWaitSpot(updated);
            await deps.store.appendEvent(
              makeEvent({
                queueId,
                eventType: 'WAITSPOT_STATUS_CHANGED',
                actorType: 'operator',
                now,
                previousState: existing.status,
                newState: updated.status,
                metadata: { spotId: updated.spotId, availableSlots: updated.availableSlots ?? null },
              })
            );
            return makeResponse(200, { waitSpot: toPublicWaitSpot(updated, now) }, corsOrigin);
          }

          if (method === 'DELETE') {
            if (!requireOperator(event, queueId)) {
              return errResp(401, 'UNAUTHORIZED', 'Valid operator token required.', corsOrigin);
            }
            const ok = await deps.store.deleteWaitSpot(queueId, spotId);
            if (!ok) return errResp(404, 'NOT_FOUND', 'Waiting location not found.', corsOrigin);
            return makeResponse(200, { ok: true, spotId }, corsOrigin);
          }
        }

        // 4. POST /queues/{id}/tokens (join by QR, requires joinKey in body)
        if (method === 'POST' && sub === '/tokens') {
          const body = parseJsonBody(event);
          if (!body) return errResp(400, 'BAD_JSON', 'Request body must be valid JSON.', corsOrigin);

          const joinKey = typeof body.joinKey === 'string' ? body.joinKey.trim() : '';
          if (!joinKey) {
            return errResp(403, 'BAD_JOIN_KEY', 'A valid join key is required.', corsOrigin);
          }

          const q = await deps.store.getQueue(queueId);
          if (!q) return errResp(404, 'NOT_FOUND', 'Queue not found.', corsOrigin);
          if (!constantTimeStringEqual(joinKey, q.joinKey)) {
            return errResp(403, 'BAD_JOIN_KEY', 'This QR link key is not valid.', corsOrigin);
          }

          const ip = getClientIp(event);
          if (!deps.rateLimiter.allow(`tokens:${ip}:${queueId}`, 20, 60_000, nowFn().getTime())) {
            return errResp(429, 'RATE_LIMITED', 'Too many requests. Please wait a moment.', corsOrigin);
          }

          let phone: string | undefined;
          if (typeof body.phone === 'string' && body.phone.trim().length > 0) {
            const norm = normalizeIndianPhone(body.phone);
            if (!norm) {
              return errResp(400, 'BAD_PHONE', 'Enter a valid 10-digit Indian mobile number.', corsOrigin);
            }
            phone = norm;
          }

          const existingTokenId =
            typeof body.existingTokenId === 'string' && body.existingTokenId.trim().length > 0
              ? body.existingTokenId.trim()
              : null;
          if (existingTokenId) {
            const existing = await deps.store.getTokenById(existingTokenId);
            if (existing && existing.queueId === queueId) {
              return makeResponse(
                200,
                { tokenId: existing.tokenId, number: existing.number, alreadyJoined: true },
                corsOrigin
              );
            }
          }

          const now = nowFn();
          const name =
            typeof body.name === 'string' && body.name.trim().length > 0
              ? body.name.trim().slice(0, 60)
              : undefined;
          const result = await deps.store.issueTokenAtomic({
            queueId,
            tokenId: generateTokenId(),
            name,
            phone,
            lang: parseLang(body.lang),
            issuedBy: 'self',
            joinedAt: now.toISOString(),
            ttl: ttlFromNow(now),
          });
          if (!result.alreadyJoined) {
            await deps.store.appendEvent(
              makeEvent({
                queueId,
                tokenId: result.token.tokenId,
                eventType: 'TOKEN_ISSUED',
                actorType: 'patient',
                now,
                newState: 'waiting',
                metadata: { number: result.token.number, issuedBy: 'self' },
                idempotencyKey: `token_issued:${result.token.tokenId}`,
              })
            );
          }
          structuredLog('info', 'token_joined', {
            queueId,
            number: result.token.number,
            alreadyJoined: result.alreadyJoined,
          });

          return makeResponse(
            result.alreadyJoined ? 200 : 201,
            {
              tokenId: result.token.tokenId,
              number: result.token.number,
              alreadyJoined: result.alreadyJoined,
            },
            corsOrigin
          );
        }

        // 5. POST /queues/{id}/tokens/issue (operator issued paper slip)
        if (method === 'POST' && sub === '/tokens/issue') {
          if (!requireOperator(event, queueId)) {
            return errResp(401, 'UNAUTHORIZED', 'Valid operator token required.', corsOrigin);
          }
          const body = parseJsonBody(event);
          if (!body) return errResp(400, 'BAD_JSON', 'Request body must be valid JSON.', corsOrigin);

          let phone: string | undefined;
          if (typeof body.phone === 'string' && body.phone.trim().length > 0) {
            const norm = normalizeIndianPhone(body.phone);
            if (!norm) {
              return errResp(400, 'BAD_PHONE', 'Enter a valid 10-digit Indian mobile number.', corsOrigin);
            }
            phone = norm;
          }

          const now = nowFn();
          const name =
            typeof body.name === 'string' && body.name.trim().length > 0
              ? body.name.trim().slice(0, 60)
              : undefined;
          const result = await deps.store.issueTokenAtomic({
            queueId,
            tokenId: generateTokenId(),
            name,
            phone,
            lang: parseLang(body.lang),
            issuedBy: 'operator',
            joinedAt: now.toISOString(),
            ttl: ttlFromNow(now),
          });
          if (!result.alreadyJoined) {
            await deps.store.appendEvent(
              makeEvent({
                queueId,
                tokenId: result.token.tokenId,
                eventType: 'TOKEN_ISSUED',
                actorType: 'operator',
                now,
                newState: 'waiting',
                metadata: { number: result.token.number, issuedBy: 'operator' },
                idempotencyKey: `token_issued:${result.token.tokenId}`,
              })
            );
          }
          structuredLog('info', 'token_issued_operator', { queueId, number: result.token.number });
          return makeResponse(
            201,
            { tokenId: result.token.tokenId, number: result.token.number },
            corsOrigin
          );
        }

        // 6. POST /queues/{id}/next
        if (method === 'POST' && sub === '/next') {
          if (!requireOperator(event, queueId)) {
            return errResp(401, 'UNAUTHORIZED', 'Valid operator token required.', corsOrigin);
          }
          const body = parseJsonBody(event);
          if (!body) return errResp(400, 'BAD_JSON', 'Request body must be valid JSON.', corsOrigin);
          const expectedVersion = body.version;
          if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion)) {
            return errResp(400, 'BAD_VERSION', 'Numeric queue version is required.', corsOrigin);
          }

          const q = await deps.store.getQueue(queueId);
          if (!q) return errResp(404, 'NOT_FOUND', 'Queue not found.', corsOrigin);
          if (q.version !== expectedVersion) {
            return errResp(409, 'VERSION_CONFLICT', 'Queue was updated elsewhere.', corsOrigin);
          }

          const now = nowFn();
          const nowIso = now.toISOString();
          const tokens = await deps.store.listQueueTokens(queueId);
          const outcome = q.status === 'open' ? startServing(q, tokens, now) : callNext(q, tokens, now);

          if (!outcome.queueEmpty) {
            // Defer setting alertedAt until atomic claimTokenAlert executes below so SMS sends at most once.
            const alertNums = new Set(outcome.alertedTokens.map((t) => t.number));
            const tokensToPersist = outcome.tokens.map((t) =>
              alertNums.has(t.number) ? { ...t, alertedAt: null } : t
            );
            const events: QueueEvent[] = [];
            const prevCalled = tokens.find((t) => t.status === 'called');
            if (prevCalled) {
              events.push(
                makeEvent({
                  queueId,
                  tokenId: prevCalled.tokenId,
                  eventType: 'TOKEN_SERVED',
                  actorType: 'operator',
                  now,
                  previousState: 'called',
                  newState: 'served',
                  metadata: { number: prevCalled.number },
                })
              );
            }
            if (outcome.calledToken) {
              events.push(
                makeEvent({
                  queueId,
                  tokenId: outcome.calledToken.tokenId,
                  eventType: 'TOKEN_CALLED',
                  actorType: 'operator',
                  now,
                  previousState: 'waiting',
                  newState: 'called',
                  metadata: { number: outcome.calledToken.number },
                })
              );
            }
            await deps.store.commitQueueTransition({
              queueId,
              expectedVersion,
              nextQueue: { ...q, ...outcome.queue },
              updatedTokens: tokensToPersist,
              events,
            });
          }

          const alertedIds = await dispatchAlertsBestEffort(
            deps,
            queueId,
            q.name,
            outcome.alertedTokens,
            outcome.tokens,
            nowIso
          );

          // WalkBack departure alerts (best-effort, idempotent per token)
          // Only send separately when a family selected a waiting spot with walk time > 0
          // AND didn't already receive a turn-near SMS in this exact same transition.
          if (!outcome.queueEmpty && outcome.queue.status === 'serving') {
            const justAlertedSet = new Set(alertedIds);
            for (const tok of outcome.tokens) {
              if (tok.status !== 'waiting' || tok.departureAlertedAt) continue;
              if (justAlertedSet.has(tok.tokenId)) continue;
              if (!tok.selectedWalkingMinutes || tok.selectedWalkingMinutes <= 0) continue;
              const ahead = peopleAhead(outcome.tokens, tok.tokenId);
              const wb = computeWalkBack({
                queueStatus: outcome.queue.status,
                serviceStart: outcome.queue.serviceStart,
                peopleAhead: ahead,
                tokens: outcome.tokens,
                walkingMinutes: tok.selectedWalkingMinutes ?? 0,
                now,
              });
              if (
                shouldSendDepartureAlert({
                  queueStatus: outcome.queue.status,
                  tokenStatus: tok.status,
                  departureAlertedAt: tok.departureAlertedAt,
                  walkBack: wb,
                  now,
                })
              ) {
                const claimed = await deps.store.claimTokenDepartureAlert(
                  queueId,
                  tok.number,
                  nowIso
                );
                if (!claimed) continue;
                await deps.store.appendEvent(
                  makeEvent({
                    queueId,
                    tokenId: tok.tokenId,
                    eventType: 'DEPARTURE_ALERT_SENT',
                    actorType: 'system',
                    now,
                    metadata: {
                      number: tok.number,
                      walkingMinutes: tok.selectedWalkingMinutes ?? 0,
                    },
                    idempotencyKey: `departure_alert:${tok.tokenId}`,
                  })
                );
                const recipients = getActiveRecipients(tok);
                const link = `${deps.publicBaseUrl.replace(/\/$/, '')}/t/${tok.tokenId}`;
                for (const r of recipients) {
                  try {
                    await deps.sms.send({
                      to: r.phone,
                      body: buildDepartureSms({
                        lang: r.lang,
                        tokenNumber: tok.number,
                        place: q.name,
                        walkingMinutes: tok.selectedWalkingMinutes ?? 0,
                        link,
                      }),
                    });
                  } catch (err) {
                    structuredLog('warn', 'departure_sms_failed', {
                      queueId,
                      tokenNumber: tok.number,
                      reason: err instanceof Error ? err.message : 'unknown',
                    });
                  }
                }
              }
            }
          }

          structuredLog('info', 'queue_next', {
            queueId,
            queueEmpty: outcome.queueEmpty,
            nowServing: outcome.queue.nowServing,
            alertsSent: alertedIds.length,
          });

          return makeResponse(
            200,
            {
              queueEmpty: outcome.queueEmpty,
              nowServing: outcome.queue.nowServing,
              calledToken: outcome.calledToken ? toPublicToken(outcome.calledToken) : null,
              alertedTokenIds: alertedIds,
              version: outcome.queue.version,
            },
            corsOrigin
          );
        }

        // 7. POST /queues/{id}/missed
        if (method === 'POST' && sub === '/missed') {
          if (!requireOperator(event, queueId)) {
            return errResp(401, 'UNAUTHORIZED', 'Valid operator token required.', corsOrigin);
          }
          const body = parseJsonBody(event);
          if (!body) return errResp(400, 'BAD_JSON', 'Request body must be valid JSON.', corsOrigin);
          const expectedVersion = body.version;
          if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion)) {
            return errResp(400, 'BAD_VERSION', 'Numeric queue version is required.', corsOrigin);
          }

          const q = await deps.store.getQueue(queueId);
          if (!q) return errResp(404, 'NOT_FOUND', 'Queue not found.', corsOrigin);
          if (q.version !== expectedVersion) {
            return errResp(409, 'VERSION_CONFLICT', 'Queue was updated elsewhere.', corsOrigin);
          }

          const now = nowFn();
          const nowIso = now.toISOString();
          const tokens = await deps.store.listQueueTokens(queueId);
          const outcome = markMissedAndCallNext(q, tokens, now);

          const alertNums = new Set(outcome.alertedTokens.map((t) => t.number));
          const tokensToPersist = outcome.tokens.map((t) =>
            alertNums.has(t.number) ? { ...t, alertedAt: null } : t
          );

          const missedEvents: QueueEvent[] = [];
          const prevCalledForMiss = tokens.find((t) => t.status === 'called');
          if (prevCalledForMiss) {
            missedEvents.push(
              makeEvent({
                queueId,
                tokenId: prevCalledForMiss.tokenId,
                eventType: 'TOKEN_MISSED',
                actorType: 'operator',
                now,
                previousState: 'called',
                newState: 'missed',
                metadata: { number: prevCalledForMiss.number },
              })
            );
          }
          if (outcome.calledToken) {
            missedEvents.push(
              makeEvent({
                queueId,
                tokenId: outcome.calledToken.tokenId,
                eventType: 'TOKEN_CALLED',
                actorType: 'operator',
                now,
                previousState: 'waiting',
                newState: 'called',
                metadata: { number: outcome.calledToken.number },
              })
            );
          }

          await deps.store.commitQueueTransition({
            queueId,
            expectedVersion,
            nextQueue: { ...q, ...outcome.queue },
            updatedTokens: tokensToPersist,
            events: missedEvents,
          });

          const alertedIds = await dispatchAlertsBestEffort(
            deps,
            queueId,
            q.name,
            outcome.alertedTokens,
            outcome.tokens,
            nowIso
          );

          structuredLog('info', 'queue_missed', {
            queueId,
            queueEmpty: outcome.queueEmpty,
            nowServing: outcome.queue.nowServing,
          });

          return makeResponse(
            200,
            {
              queueEmpty: outcome.queueEmpty,
              nowServing: outcome.queue.nowServing,
              calledToken: outcome.calledToken ? toPublicToken(outcome.calledToken) : null,
              alertedTokenIds: alertedIds,
              version: outcome.queue.version,
            },
            corsOrigin
          );
        }

        // 8. POST /queues/{id}/recall
        if (method === 'POST' && sub === '/recall') {
          if (!requireOperator(event, queueId)) {
            return errResp(401, 'UNAUTHORIZED', 'Valid operator token required.', corsOrigin);
          }
          const body = parseJsonBody(event);
          if (!body) return errResp(400, 'BAD_JSON', 'Request body must be valid JSON.', corsOrigin);
          const tokenNumber = body.number;
          const expectedVersion = body.version;
          if (typeof tokenNumber !== 'number' || !Number.isInteger(tokenNumber) || tokenNumber <= 0) {
            return errResp(400, 'BAD_NUMBER', 'Valid positive token number is required.', corsOrigin);
          }
          if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion)) {
            return errResp(400, 'BAD_VERSION', 'Numeric queue version is required.', corsOrigin);
          }

          const q = await deps.store.getQueue(queueId);
          if (!q) return errResp(404, 'NOT_FOUND', 'Queue not found.', corsOrigin);
          if (q.version !== expectedVersion) {
            return errResp(409, 'VERSION_CONFLICT', 'Queue was updated elsewhere.', corsOrigin);
          }

          const tokens = await deps.store.listQueueTokens(queueId);
          const now = nowFn();
          const res = recallToken(q, tokens, tokenNumber, now);
          if (!res.recalledToken) {
            return errResp(404, 'NOT_FOUND', 'Missed token number not found.', corsOrigin);
          }

          await deps.store.commitQueueTransition({
            queueId,
            expectedVersion,
            nextQueue: { ...q, ...res.queue },
            updatedTokens: [res.recalledToken],
            events: [
              makeEvent({
                queueId,
                tokenId: res.recalledToken.tokenId,
                eventType: 'TOKEN_RECALLED',
                actorType: 'operator',
                now,
                previousState: 'missed',
                newState: 'waiting',
                metadata: {
                  number: tokenNumber,
                  recallCount: res.recalledToken.recallCount ?? 1,
                },
              }),
            ],
          });

          structuredLog('info', 'token_recalled', { queueId, number: tokenNumber });
          return makeResponse(
            200,
            { recalledToken: toPublicToken(res.recalledToken), version: res.queue.version },
            corsOrigin
          );
        }

        // 9. POST /queues/{id}/status
        if (method === 'POST' && sub === '/status') {
          if (!requireOperator(event, queueId)) {
            return errResp(401, 'UNAUTHORIZED', 'Valid operator token required.', corsOrigin);
          }
          const body = parseJsonBody(event);
          if (!body) return errResp(400, 'BAD_JSON', 'Request body must be valid JSON.', corsOrigin);
          const rawStatus = body.status;
          const expectedVersion = body.version;
          if (rawStatus !== 'serving' && rawStatus !== 'paused' && rawStatus !== 'closed') {
            return errResp(400, 'BAD_STATUS', 'Status must be serving, paused, or closed.', corsOrigin);
          }
          const status: QueueStatus = rawStatus;
          if (typeof expectedVersion !== 'number' || !Number.isInteger(expectedVersion)) {
            return errResp(400, 'BAD_VERSION', 'Numeric queue version is required.', corsOrigin);
          }

          const q = await deps.store.getQueue(queueId);
          if (!q) return errResp(404, 'NOT_FOUND', 'Queue not found.', corsOrigin);
          if (q.version !== expectedVersion) {
            return errResp(409, 'VERSION_CONFLICT', 'Queue was updated elsewhere.', corsOrigin);
          }

          const now = nowFn();
          const nowIso = now.toISOString();
          const pauseReasonRaw = typeof body.pauseReason === 'string' ? body.pauseReason.trim() : '';
          const pauseReason: PauseReason | null =
            status === 'paused' && VALID_PAUSE_REASONS.has(pauseReasonRaw as PauseReason)
              ? (pauseReasonRaw as PauseReason)
              : status === 'paused'
                ? 'OTHER'
                : null;
          const pauseMessage =
            status === 'paused' && typeof body.pauseMessage === 'string' && body.pauseMessage.trim()
              ? body.pauseMessage.trim().slice(0, 160)
              : null;
          const expectedResumeAt =
            status === 'paused' && typeof body.expectedResumeAt === 'string' && body.expectedResumeAt.trim()
              ? body.expectedResumeAt.trim().slice(0, 64)
              : null;
          const pauseNotes =
            status === 'paused' && typeof body.pauseNotes === 'string' && body.pauseNotes.trim()
              ? body.pauseNotes.trim().slice(0, 200)
              : null;

          const updatedQueue = {
            ...q,
            status,
            version: q.version + 1,
            pauseReason: status === 'paused' ? pauseReason : null,
            pauseMessage: status === 'paused' ? pauseMessage : null,
            expectedResumeAt: status === 'paused' ? expectedResumeAt : null,
            pauseNotes: status === 'paused' ? pauseNotes : null,
            pausedAt: status === 'paused' ? nowIso : q.pausedAt ?? null,
            resumedAt: status === 'serving' && q.status === 'paused' ? nowIso : q.resumedAt ?? null,
          };

          const eventType: QueueEventType =
            status === 'paused'
              ? 'QUEUE_PAUSED'
              : status === 'closed'
                ? 'QUEUE_CLOSED'
                : 'QUEUE_RESUMED';

          await deps.store.commitQueueTransition({
            queueId,
            expectedVersion,
            nextQueue: updatedQueue,
            updatedTokens: [],
            events: [
              makeEvent({
                queueId,
                eventType,
                actorType: 'operator',
                now,
                previousState: q.status,
                newState: status,
                metadata: {
                  pauseReason,
                  expectedResumeAt,
                },
                idempotencyKey: `queue_status:${queueId}:${updatedQueue.version}`,
              }),
            ],
          });

          const tokens = await deps.store.listQueueTokens(queueId);

          // Idempotent pause / resume notifications (only for active waiting/called tokens)
          if (status === 'paused' || (status === 'serving' && q.status === 'paused')) {
            const active = tokens.filter((t) => t.status === 'waiting' || t.status === 'called');
            for (const tok of active) {
              const recipients = getActiveRecipients(tok);
              if (recipients.length === 0) continue;
              const link = `${deps.publicBaseUrl.replace(/\/$/, '')}/t/${tok.tokenId}`;
              for (const r of recipients) {
                const bodyText =
                  status === 'paused'
                    ? buildQueuePausedSms({
                        lang: r.lang,
                        tokenNumber: tok.number,
                        place: q.name,
                        resumeLabel: expectedResumeAt,
                        link,
                      })
                    : buildQueueResumedSms({
                        lang: r.lang,
                        tokenNumber: tok.number,
                        place: q.name,
                        link,
                      });
                try {
                  await deps.sms.send({ to: r.phone, body: bodyText });
                } catch (err) {
                  structuredLog('warn', 'continuity_sms_failed', {
                    queueId,
                    tokenNumber: tok.number,
                    reason: err instanceof Error ? err.message : 'unknown',
                  });
                }
              }
            }
          }

          structuredLog('info', 'queue_status_changed', { queueId, status, pauseReason });
          return makeResponse(200, toPublicQueue(updatedQueue, tokens), corsOrigin);
        }

        // 10. POST /queues/{id}/cold-check
        if (method === 'POST' && sub === '/cold-check') {
          if (!requireOperator(event, queueId)) {
            return errResp(401, 'UNAUTHORIZED', 'Valid operator token required.', corsOrigin);
          }
          const q = await deps.store.getQueue(queueId);
          if (!q) return errResp(404, 'NOT_FOUND', 'Queue not found.', corsOrigin);

          const lat = q.lat ?? Number(process.env.WEATHER_LAT || '28.5672');
          const lon = q.lon ?? Number(process.env.WEATHER_LON || '77.2100');
          const snap = await deps.weather.getForecastLowC(lat, lon);
          let notifiedOperator = false;
          let banner: string | null = null;

          if (snap.isColdNight) {
            banner = formatColdNightBanner(snap.lowC);
            const shouldNotify = await deps.store.markColdNight(queueId, snap.lowC, nowFn().toISOString());
            if (shouldNotify && q.operatorPhone) {
              try {
                await deps.sms.send({
                  to: q.operatorPhone,
                  body: `Baari: Cold night (${snap.lowC} C) at ${q.name}. Consider opening the queue early.`,
                });
                notifiedOperator = true;
              } catch (err) {
                structuredLog('warn', 'cold_sms_failed', {
                  queueId,
                  reason: err instanceof Error ? err.message : 'unknown',
                });
              }
            }
          }

          structuredLog('info', 'cold_check', { queueId, lowC: snap.lowC, coldNight: snap.isColdNight });
          return makeResponse(
            200,
            {
              coldNight: snap.isColdNight,
              coldLowC: snap.lowC,
              banner,
              notifiedOperator,
            },
            corsOrigin
          );
        }
      }

      // 11. GET /tokens/{tokenId} and patient sub-routes
      const tokMatch = /^\/tokens\/([A-Za-z0-9_-]{4,24})(\/.+)?$/.exec(path);
      if (tokMatch && tokMatch[1]) {
        const tokenId = tokMatch[1];
        const sub = tokMatch[2] || '';

        // 11a. GET /tokens/{tokenId}
        if (method === 'GET' && sub === '') {
          const tok = await deps.store.getTokenById(tokenId);
          if (!tok) return errResp(404, 'NOT_FOUND', 'Token not found.', corsOrigin);

          const q = await deps.store.getQueue(tok.queueId);
          if (!q) return errResp(404, 'NOT_FOUND', 'Queue not found.', corsOrigin);

          const [tokens, spots, tokenEvents] = await Promise.all([
            deps.store.listQueueTokens(q.queueId),
            deps.store.listWaitSpots(q.queueId),
            deps.store.listTokenEvents(q.queueId, tok.tokenId, 10),
          ]);
          const ahead = peopleAhead(tokens, tok.tokenId);
          const displayState = deriveTokenViewState(q.status, tok, ahead);
          const waitingCount = countWaiting(tokens);
          const now = nowFn();
          const est = computeEstimate({
            queueStatus: q.status,
            serviceStart: q.serviceStart,
            peopleAhead: ahead,
            tokens,
            now,
          });
          const publicSpots = spots.map((s) => toPublicWaitSpot(s, now));
          const walkBack = computeWalkBack({
            queueStatus: q.status,
            serviceStart: q.serviceStart,
            peopleAhead: ahead,
            tokens,
            walkingMinutes: tok.selectedWalkingMinutes ?? 0,
            now,
          });

          const view: TokenView = {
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
            departureAlertedAt: tok.departureAlertedAt ?? null,
            selectedSpotId: tok.selectedSpotId ?? null,
            selectedWalkingMinutes: tok.selectedWalkingMinutes ?? null,
            walkBack,
            availableWaitSpots: publicSpots,
            acknowledgedAt: tok.acknowledgedAt ?? null,
            arrivedAt: tok.arrivedAt ?? null,
            graceExpiresAt: tok.graceExpiresAt ?? null,
            backupContacts: toPublicBackupContacts(tok.backupContacts),
            recentEvents: tokenEvents.map((e) => ({
              eventId: e.eventId,
              eventType: e.eventType,
              timestamp: e.timestamp,
              newState: e.newState ?? null,
            })),
            progress: computeTurnProgress(displayState, ahead, waitingCount),
            queue: toPublicQueue(q, tokens),
            updatedAt: now.toISOString(),
          };

          // Public token response NEVER includes phone, pinHash, or joinKey.
          return makeResponse(200, view, corsOrigin);
        }

        // 11b. POST /tokens/{tokenId}/waitspot (SafeWait selection)
        if (method === 'POST' && sub === '/waitspot') {
          const tok = await deps.store.getTokenById(tokenId);
          if (!tok) return errResp(404, 'NOT_FOUND', 'Token not found.', corsOrigin);
          const body = parseJsonBody(event);
          if (!body) return errResp(400, 'BAD_JSON', 'Request body must be valid JSON.', corsOrigin);

          const spotId = typeof body.spotId === 'string' ? body.spotId.trim() : '';
          let walkingMinutes = 0;
          let savedSpotId: string | null = null;

          if (spotId) {
            const spot = await deps.store.getWaitSpot(tok.queueId, spotId);
            if (!spot) return errResp(404, 'NOT_FOUND', 'Waiting location not found.', corsOrigin);
            savedSpotId = spot.spotId;
            walkingMinutes = spot.walkingMinutes;
          } else if (typeof body.walkingMinutes === 'number' && Number.isFinite(body.walkingMinutes)) {
            walkingMinutes = Math.max(0, Math.min(120, Math.round(body.walkingMinutes)));
          }

          const now = nowFn();
          await deps.store.updateTokenFields(tok.queueId, tok.number, {
            selectedSpotId: savedSpotId,
            selectedWalkingMinutes: walkingMinutes,
          });
          await deps.store.appendEvent(
            makeEvent({
              queueId: tok.queueId,
              tokenId: tok.tokenId,
              eventType: 'WAITSPOT_SELECTED',
              actorType: 'patient',
              now,
              metadata: { spotId: savedSpotId, walkingMinutes },
            })
          );
          return makeResponse(
            200,
            { selectedSpotId: savedSpotId, selectedWalkingMinutes: walkingMinutes },
            corsOrigin
          );
        }

        // 11c. POST /tokens/{tokenId}/ack (FairCall: "I'm on my way")
        if (method === 'POST' && sub === '/ack') {
          const tok = await deps.store.getTokenById(tokenId);
          if (!tok) return errResp(404, 'NOT_FOUND', 'Token not found.', corsOrigin);
          if (tok.acknowledgedAt) {
            return makeResponse(200, { acknowledgedAt: tok.acknowledgedAt, alreadyAcknowledged: true }, corsOrigin);
          }
          const now = nowFn();
          const ts = now.toISOString();
          await deps.store.updateTokenFields(tok.queueId, tok.number, { acknowledgedAt: ts });
          await deps.store.appendEvent(
            makeEvent({
              queueId: tok.queueId,
              tokenId: tok.tokenId,
              eventType: 'CALL_ACKNOWLEDGED',
              actorType: 'patient',
              now,
              idempotencyKey: `ack:${tok.tokenId}`,
            })
          );
          return makeResponse(200, { acknowledgedAt: ts, alreadyAcknowledged: false }, corsOrigin);
        }

        // 11d. POST /tokens/{tokenId}/arrive (FairCall: "I've reached the gate")
        if (method === 'POST' && sub === '/arrive') {
          const tok = await deps.store.getTokenById(tokenId);
          if (!tok) return errResp(404, 'NOT_FOUND', 'Token not found.', corsOrigin);
          if (tok.arrivedAt) {
            return makeResponse(200, { arrivedAt: tok.arrivedAt, alreadyArrived: true }, corsOrigin);
          }
          const now = nowFn();
          const ts = now.toISOString();
          await deps.store.updateTokenFields(tok.queueId, tok.number, {
            arrivedAt: ts,
            acknowledgedAt: tok.acknowledgedAt ?? ts,
          });
          await deps.store.appendEvent(
            makeEvent({
              queueId: tok.queueId,
              tokenId: tok.tokenId,
              eventType: 'ARRIVAL_CONFIRMED',
              actorType: 'patient',
              now,
              idempotencyKey: `arrive:${tok.tokenId}`,
            })
          );
          return makeResponse(200, { arrivedAt: ts, alreadyArrived: false }, corsOrigin);
        }

        // 11e. POST /tokens/{tokenId}/backup-contacts (Family Safety Net)
        if (method === 'POST' && sub === '/backup-contacts') {
          const tok = await deps.store.getTokenById(tokenId);
          if (!tok) return errResp(404, 'NOT_FOUND', 'Token not found.', corsOrigin);
          const body = parseJsonBody(event);
          if (!body) return errResp(400, 'BAD_JSON', 'Request body must be valid JSON.', corsOrigin);
          if (body.consent !== true) {
            return errResp(
              400,
              'CONSENT_REQUIRED',
              'Explicit consent is required to add a backup contact.',
              corsOrigin
            );
          }
          const phone = typeof body.phone === 'string' ? normalizeIndianPhone(body.phone) : null;
          if (!phone) {
            return errResp(400, 'BAD_PHONE', 'Enter a valid 10-digit Indian mobile number.', corsOrigin);
          }
          const existing = [...(tok.backupContacts ?? [])];
          const active = existing.filter((c) => !c.revokedAt);
          if (active.some((c) => c.phone === phone)) {
            return makeResponse(
              200,
              { backupContacts: toPublicBackupContacts(existing), alreadyAdded: true },
              corsOrigin
            );
          }
          if (active.length >= CONFIG.MAX_BACKUP_CONTACTS) {
            return errResp(
              400,
              'MAX_CONTACTS',
              `Maximum ${CONFIG.MAX_BACKUP_CONTACTS} backup contacts allowed.`,
              corsOrigin
            );
          }
          const now = nowFn();
          const contact: BackupContact = {
            contactId: generateTokenId(),
            label:
              typeof body.label === 'string' && body.label.trim().length > 0
                ? body.label.trim().slice(0, 40)
                : undefined,
            phone,
            lang: parseLang(body.lang),
            consentedAt: now.toISOString(),
            consentPurpose: 'Queue turn and departure alerts only (48h retention).',
            revokedAt: null,
          };
          existing.push(contact);
          await deps.store.updateTokenFields(tok.queueId, tok.number, { backupContacts: existing });
          await deps.store.appendEvent(
            makeEvent({
              queueId: tok.queueId,
              tokenId: tok.tokenId,
              eventType: 'BACKUP_CONTACT_ADDED',
              actorType: 'patient',
              now,
              metadata: { contactId: contact.contactId },
            })
          );
          return makeResponse(
            201,
            { backupContacts: toPublicBackupContacts(existing), contactId: contact.contactId },
            corsOrigin
          );
        }

        // 11f. DELETE /tokens/{tokenId}/backup-contacts/{contactId}
        const bcMatch = /^\/backup-contacts\/([A-Za-z0-9_-]{4,24})$/.exec(sub);
        if (method === 'DELETE' && bcMatch && bcMatch[1]) {
          const contactId = bcMatch[1];
          const tok = await deps.store.getTokenById(tokenId);
          if (!tok) return errResp(404, 'NOT_FOUND', 'Token not found.', corsOrigin);
          const now = nowFn();
          const existing = [...(tok.backupContacts ?? [])];
          const target = existing.find((c) => c.contactId === contactId);
          if (!target) {
            return errResp(404, 'NOT_FOUND', 'Backup contact not found.', corsOrigin);
          }
          target.revokedAt = now.toISOString();
          await deps.store.updateTokenFields(tok.queueId, tok.number, { backupContacts: existing });
          await deps.store.appendEvent(
            makeEvent({
              queueId: tok.queueId,
              tokenId: tok.tokenId,
              eventType: 'BACKUP_CONTACT_REVOKED',
              actorType: 'patient',
              now,
              metadata: { contactId },
            })
          );
          return makeResponse(
            200,
            { backupContacts: toPublicBackupContacts(existing) },
            corsOrigin
          );
        }
      }

      return errResp(404, 'NOT_FOUND', `Route ${method} ${path} not found.`, corsOrigin);
    } catch (err) {
      if (err instanceof StoreError) {
        if (err.code === 'QUEUE_CLOSED' || err.code === 'VERSION_CONFLICT') {
          return errResp(409, err.code, err.message, corsOrigin);
        }
        if (err.code === 'NOT_FOUND') {
          return errResp(404, err.code, err.message, corsOrigin);
        }
      }
      structuredLog('error', 'unhandled_error', {
        path,
        method,
        reason: err instanceof Error ? err.message : 'unknown',
      });
      return errResp(500, 'INTERNAL_ERROR', 'Something went wrong. Please try again.', corsOrigin);
    }
  };
}

function buildDefaultDeps(): AppDeps {
  const envOrigins = (process.env.ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return {
    store: createStore(),
    sms: createSmsSenderFromEnv(),
    weather: createOpenMeteoWeatherClient(),
    signingSecret: resolveSigningSecret(process.env),
    allowedOrigins: envOrigins.length > 0 ? [...DEFAULT_ORIGINS, ...envOrigins] : DEFAULT_ORIGINS,
    allowLanCors: process.env.ALLOW_LAN_CORS === 'true',
    publicBaseUrl: process.env.PUBLIC_BASE_URL || 'http://localhost:5173',
    rateLimiter: createInMemoryRateLimiter(),
  };
}

export const defaultDeps = buildDefaultDeps();
export const handler = createAppHandler(defaultDeps);
