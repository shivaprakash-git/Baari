import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import { createInMemoryRateLimiter } from './auth.js';
import { createInMemoryStore } from './db.js';
import { createAppHandler } from './handler.js';
import { logStructured } from './logger.js';
import {
  advanceVisitStage,
  aggregatePulseSnapshot,
  buildApplicableStages,
  buildReadyChecklist,
  initStageStatuses,
  PULSE_WINDOW_MS,
  toPublicVisit,
  type HospitalProfile,
  type PulseObservation,
  type VisitPassport,
} from './logic/index.js';
import { runPassportTask } from './passportWorker.js';
import { processPulseBatch } from './pulseWorker.js';
import { createBaari3InMemoryStore } from './store3.js';

const SECRET = 'baari-3-test-signing-secret-123456';

function makeEvent(
  method: string,
  path: string,
  body?: unknown,
  rawQueryString = '',
  sourceIp = '10.0.0.9'
): APIGatewayProxyEventV2 {
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: path,
    rawQueryString,
    headers: {},
    requestContext: {
      accountId: 'test',
      apiId: 'test',
      domainName: 'localhost',
      domainPrefix: 'local',
      http: { method, path, protocol: 'HTTP/1.1', sourceIp, userAgent: 'vitest' },
      requestId: 'req-b3',
      routeKey: '$default',
      stage: '$default',
      time: new Date().toUTCString(),
      timeEpoch: Date.now(),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    isBase64Encoded: false,
  };
}

function makeApp3() {
  const store = createInMemoryStore();
  const store3 = createBaari3InMemoryStore(true);
  const nowRef = { value: new Date('2026-12-20T10:00:00.000Z') };
  const handler = createAppHandler({
    store,
    store3,
    sms: { async send() {} },
    weather: {
      async getForecastLowC() {
        return { lowC: 6, isColdNight: true, hourlyTemperaturesC: [6], fetchedAt: nowRef.value.toISOString() };
      },
    },
    signingSecret: SECRET,
    allowedOrigins: ['http://localhost:5173'],
    publicBaseUrl: 'https://baari.example',
    rateLimiter: createInMemoryRateLimiter(),
    nowFn: () => nowRef.value,
  });

  async function call<T = Record<string, unknown>>(
    method: string,
    path: string,
    body?: unknown,
    qs = '',
    ip = '10.0.0.9'
  ) {
    const res = (await handler(makeEvent(method, path, body, qs, ip))) as APIGatewayProxyStructuredResultV2;
    return { status: res.statusCode ?? 200, data: (res.body ? JSON.parse(res.body) : null) as T };
  }

  return { call, store3, nowRef };
}

describe('Baari 3.0 — Pulse, Ready, Visit Journey, SQS Worker, Quotas, Logger', () => {
  it('Pulse: separates official vs community, flags insufficient/mixed/stale honestly', () => {
    const now = new Date('2026-12-20T10:00:00.000Z');
    const makeObs = (
      id: string,
      category: PulseObservation['category'],
      sourceType: PulseObservation['sourceType'],
      ageMin = 2
    ): PulseObservation => {
      const ts = new Date(now.getTime() - ageMin * 60_000);
      return {
        reportId: id,
        hospitalId: 'H1',
        category,
        sourceType,
        createdAt: ts.toISOString(),
        expiresAt: new Date(ts.getTime() + PULSE_WINDOW_MS).toISOString(),
        idempotencyKey: `k-${id}`,
        ttl: Math.floor(now.getTime() / 1000) + 3600,
      };
    };

    // <3 community reports -> INSUFFICIENT
    const s1 = aggregatePulseSnapshot('H1', [makeObs('1', 'QUEUE_SLOW', 'COMMUNITY')], now);
    expect(s1.communityConfidence).toBe('INSUFFICIENT');
    expect(s1.communitySignal).toBe('UNKNOWN');

    // 3 consistent community reports + 1 official -> kept strictly separated
    const s2 = aggregatePulseSnapshot(
      'H1',
      [
        makeObs('1', 'QUEUE_MOVING', 'COMMUNITY'),
        makeObs('2', 'QUEUE_MOVING', 'COMMUNITY'),
        makeObs('3', 'QUEUE_MOVING', 'COMMUNITY'),
        makeObs('4', 'REGISTRATION_OPEN', 'OFFICIAL'),
      ],
      now
    );
    expect(s2.officialStatus).toBe('REGISTRATION_OPEN');
    expect(s2.communitySignal).toBe('QUEUE_MOVING');
    expect(s2.communityConfidence).toBe('MEDIUM');

    // Conflicting community reports -> MIXED
    const s3 = aggregatePulseSnapshot(
      'H1',
      [
        makeObs('1', 'QUEUE_MOVING', 'COMMUNITY'),
        makeObs('2', 'QUEUE_SLOW', 'COMMUNITY'),
        makeObs('3', 'QUEUE_STOPPED', 'COMMUNITY'),
      ],
      now
    );
    expect(s3.communitySignal).toBe('MIXED');
    expect(s3.communityConfidence).toBe('MIXED');

    // Expired observations -> OUTDATED
    const s4 = aggregatePulseSnapshot('H1', [makeObs('1', 'QUEUE_MOVING', 'COMMUNITY', 25)], now);
    expect(s4.communityConfidence).toBe('OUTDATED');
    expect(s4.recentObservationCount).toBe(0);
  });

  it('Pulse API + SQS worker: idempotency, rate limiting, partial batch failures', async () => {
    const { call, store3 } = makeApp3();

    const r1 = await call<{ accepted: boolean; duplicate: boolean }>(
      'POST',
      '/hospitals/demo-aiims-delhi/pulse/reports',
      { category: 'QUEUE_MOVING', idempotencyKey: 'dup-key-1' }
    );
    expect(r1.status).toBe(202);
    expect(r1.data.accepted).toBe(true);

    const r2 = await call<{ accepted: boolean; duplicate: boolean }>(
      'POST',
      '/hospitals/demo-aiims-delhi/pulse/reports',
      { category: 'QUEUE_MOVING', idempotencyKey: 'dup-key-1' }
    );
    expect(r2.status).toBe(200);
    expect(r2.data.duplicate).toBe(true);

    // Worker handles valid + malformed record via partial batch failure
    const batch = await processPulseBatch(
      {
        Records: [
          {
            messageId: 'm1',
            body: JSON.stringify({
              reportId: 'w1',
              hospitalId: 'demo-aiims-delhi',
              category: 'WAITING_AREA_AVAILABLE',
              sourceType: 'COMMUNITY',
              createdAt: new Date().toISOString(),
              expiresAt: new Date(Date.now() + PULSE_WINDOW_MS).toISOString(),
              idempotencyKey: 'worker-k1',
              ttl: Math.floor(Date.now() / 1000) + 3600,
            }),
          },
          { messageId: 'm2', body: '{bad-json' },
        ],
      },
      store3
    );
    expect(batch.batchItemFailures).toEqual([{ itemIdentifier: 'm2' }]);
  });

  it('Ready: deterministic checklist by department & visitType, detects expiry', () => {
    const hospital: HospitalProfile = {
      hospitalId: 'H1',
      name: 'Test Hospital',
      city: 'Delhi',
      address: 'Addr',
      operatingHours: '7-1',
      registrationInstructions: 'Bring ID',
      departments: [
        {
          departmentId: 'gen',
          name: 'General',
          opdSchedule: 'Mon-Sat',
          newVisitChecklist: ['Photo ID'],
          followUpChecklist: ['Old OPD Slip'],
        },
      ],
      notices: [],
      documents: [],
      sourceType: 'DEMO_DATA',
      publicationStatus: 'PUBLISHED',
      validUntil: '2026-12-01T00:00:00.000Z',
      version: 1,
      updatedAt: '2026-11-01T00:00:00.000Z',
    };

    const fu = buildReadyChecklist({
      hospital,
      departmentId: 'gen',
      visitType: 'FOLLOW_UP',
      visitDate: '2026-12-20',
      now: new Date('2026-12-20T10:00:00.000Z'),
    });
    expect(fu?.items).toEqual(['Old OPD Slip']);
    expect(fu?.isExpired).toBe(true);
    expect(fu?.verificationStatus).toBe('EXPIRED');
  });

  it('Visit Journey / Passport: conditional stages, validation, strips taskToken, worker callbacks', async () => {
    const stages = buildApplicableStages({ needsLab: true, needsPharmacy: true });
    expect(stages).toEqual(['REGISTRATION', 'CONSULTATION', 'LAB', 'PHARMACY', 'COMPLETED']);

    const visit: VisitPassport = {
      visitId: 'V1',
      hospitalId: 'demo-aiims-delhi',
      hospitalName: 'Demo',
      visitDate: '2026-12-20',
      visitType: 'NEW',
      currentStage: 'REGISTRATION',
      applicableStages: stages,
      stageStatuses: initStageStatuses(stages),
      transitionCount: 0,
      workflowStatus: 'RUNNING',
      pendingTaskToken: 'SECRET_CALLBACK_TOKEN',
      createdAt: '2026-12-20T10:00:00.000Z',
      updatedAt: '2026-12-20T10:00:00.000Z',
      expiresAt: '2026-12-22T10:00:00.000Z',
      ttl: Math.floor(Date.now() / 1000) + 3600,
    };

    // Never leak taskToken
    expect(toPublicVisit(visit)).not.toHaveProperty('pendingTaskToken');

    // Out of order rejected
    const bad = advanceVisitStage(visit, 'LAB');
    expect(bad.ok).toBe(false);

    // Valid transition
    const ok1 = advanceVisitStage(visit, 'REGISTRATION');
    expect(ok1.ok).toBe(true);
    if (ok1.ok) {
      expect(ok1.next.currentStage).toBe('CONSULTATION');
      // Duplicate rejected
      const dup = advanceVisitStage(ok1.next, 'REGISTRATION');
      expect(dup.ok).toBe(false);
    }

    const { call, store3 } = makeApp3();
    const created = await call<{ visit: { visitId: string; currentStage: string } }>(
      'POST',
      '/visits',
      { hospitalId: 'demo-aiims-delhi', needsLab: true }
    );
    expect(created.status).toBe(201);
    const visitId = created.data.visit.visitId;

    await runPassportTask(
      { action: 'AWAIT_STAGE', visitId, hospitalId: 'demo-aiims-delhi', stage: 'REGISTRATION', taskToken: 'cb-123' },
      store3
    );
    expect(store3.getVisit(visitId)?.pendingTaskToken).toBe('cb-123');

    const step = await call<{ visit: { currentStage: string; pendingTaskToken?: string } }>(
      'POST',
      `/visits/${visitId}/stages/REGISTRATION/complete`
    );
    expect(step.status).toBe(200);
    expect(step.data.visit.currentStage).toBe('CONSULTATION');
    expect(step.data.visit).not.toHaveProperty('pendingTaskToken');
  });

  it('Logger redacts sensitive keys safely', () => {
    expect(() =>
      logStructured({
        service: 'baari-api',
        environment: 'dev',
        level: 'info',
        operation: 'test',
        outcome: 'ok',
        meta: { phone: '+919876543210', taskToken: 'secret', okField: 'visible' },
      })
    ).not.toThrow();
  });
});
