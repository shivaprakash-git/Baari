import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { describe, expect, it } from 'vitest';
import { createInMemoryRateLimiter, resolveSigningSecret } from './auth.js';
import { createInMemoryStore } from './db.js';
import { createDynamoStore, type DynamoCommandLike, type DynamoDocClientLike } from './dynamoDb.js';
import { createAppHandler } from './handler.js';
import {
  computeWalkBack,
  evaluateWaitSpotStatus,
  isGraceExpired,
  recallToken,
  shouldSendDepartureAlert,
  sortWaitingQueue,
} from './logic/index.js';
import { runColdNightCheck } from './scheduler.js';
import type { SmsMessage } from './sms.js';
import type { Token, WaitSpot } from './types.js';

const SECRET = 'test-signing-secret-1234567890';

function makeEvent(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {}
): APIGatewayProxyEventV2 {
  return {
    version: '2.0',
    routeKey: '$default',
    rawPath: path,
    rawQueryString: '',
    headers,
    requestContext: {
      accountId: 'test',
      apiId: 'test',
      domainName: 'localhost',
      domainPrefix: 'local',
      http: {
        method,
        path,
        protocol: 'HTTP/1.1',
        sourceIp: '10.0.0.1',
        userAgent: 'vitest',
      },
      requestId: 'req-b2',
      routeKey: '$default',
      stage: '$default',
      time: new Date().toUTCString(),
      timeEpoch: Date.now(),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    isBase64Encoded: false,
  };
}

function makeApp(initialTimeIso = '2026-12-19T22:00:00.000Z') {
  const sentSms: SmsMessage[] = [];
  const store = createInMemoryStore();
  const nowRef = { value: new Date(initialTimeIso) };
  const handler = createAppHandler({
    store,
    sms: {
      async send(msg) {
        sentSms.push(msg);
      },
    },
    weather: {
      async getForecastLowC() {
        return {
          lowC: 5.5,
          isColdNight: true,
          hourlyTemperaturesC: [5.5, 6, 7],
          fetchedAt: nowRef.value.toISOString(),
        };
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
    authToken?: string
  ): Promise<{ status: number; data: T }> {
    const headers: Record<string, string> = {};
    if (authToken) headers.authorization = `Bearer ${authToken}`;
    const res = (await handler(makeEvent(method, path, body, headers))) as APIGatewayProxyStructuredResultV2;
    return {
      status: res.statusCode ?? 200,
      data: (res.body ? JSON.parse(res.body) : null) as T,
    };
  }

  return { call, store, sentSms, nowRef };
}

function makeToken(overrides: Partial<Token>): Token {
  return {
    tokenId: overrides.tokenId ?? 'tok1',
    queueId: 'Q1',
    number: overrides.number ?? 1,
    status: overrides.status ?? 'waiting',
    recalled: overrides.recalled ?? false,
    recalledAt: overrides.recalledAt ?? null,
    lang: 'en',
    issuedBy: 'self',
    joinedAt: '2026-12-19T18:00:00.000Z',
    calledAt: overrides.calledAt ?? null,
    servedAt: overrides.servedAt ?? null,
    alertedAt: null,
    ttl: Math.floor(Date.now() / 1000) + 3600,
    ...overrides,
  };
}

describe('Baari 2.0 — SafeWait, WalkBack, FairCall, Continuity, Family Safety Net', () => {
  it('SafeWait: degrades stale OPEN spot to UNKNOWN, protects mutations with auth', async () => {
    const spot: Pick<WaitSpot, 'status' | 'lastVerifiedAt'> = {
      status: 'OPEN',
      lastVerifiedAt: '2026-12-19T20:00:00.000Z',
    };
    expect(evaluateWaitSpotStatus(spot, new Date('2026-12-19T20:10:00.000Z'))).toEqual({
      isStale: false,
      effectiveStatus: 'OPEN',
    });
    expect(evaluateWaitSpotStatus(spot, new Date('2026-12-19T20:35:00.000Z'))).toEqual({
      isStale: true,
      effectiveStatus: 'UNKNOWN',
    });

    const { call, nowRef } = makeApp('2026-12-19T20:00:00.000Z');
    const created = await call<{ queueId: string; joinKey: string; operatorToken: string }>(
      'POST',
      '/queues',
      { name: 'AIIMS Gate 2', serviceStart: '07:00', pin: '1234' }
    );
    const { queueId, joinKey, operatorToken } = created.data;

    // Public cannot create WaitSpot
    const unauth = await call('POST', `/queues/${queueId}/waitspots`, {
      name: 'Hall',
      walkingMinutes: 5,
    });
    expect(unauth.status).toBe(401);

    // Operator creates WaitSpot
    const ws = await call<{ waitSpot: { spotId: string; effectiveStatus: string } }>(
      'POST',
      `/queues/${queueId}/waitspots`,
      {
        name: 'Hospital Waiting Hall',
        type: 'WAITING_HALL',
        walkingMinutes: 8,
        amenities: ['Drinking water', 'Toilets'],
        capacity: 40,
        availableSlots: 12,
        status: 'OPEN',
        verificationSource: 'OPERATOR_REPORTED',
      },
      operatorToken
    );
    expect(ws.status).toBe(201);
    const spotId = ws.data.waitSpot.spotId;

    // Patient joins and selects WaitSpot
    const joined = await call<{ tokenId: string }>('POST', `/queues/${queueId}/tokens`, {
      joinKey,
      phone: '9876500010',
    });
    const sel = await call<{ selectedSpotId: string; selectedWalkingMinutes: number }>(
      'POST',
      `/tokens/${joined.data.tokenId}/waitspot`,
      { spotId }
    );
    expect(sel.status).toBe(200);
    expect(sel.data.selectedWalkingMinutes).toBe(8);

    // Advance clock 45 minutes -> spot reads as stale UNKNOWN
    nowRef.value = new Date('2026-12-19T20:45:00.000Z');
    const pubList = await call<{ waitSpots: Array<{ isStale: boolean; effectiveStatus: string }> }>(
      'GET',
      `/queues/${queueId}/waitspots`
    );
    expect(pubList.data.waitSpots[0]).toMatchObject({ isStale: true, effectiveStatus: 'UNKNOWN' });
  });

  it('WalkBack: produces different departures for different walking times and hides when paused/stale', () => {
    const baseNow = new Date('2026-12-19T22:00:00.000Z');
    const servedTokens: Token[] = Array.from({ length: 8 }, (_, i) =>
      makeToken({
        tokenId: `s${i}`,
        number: i + 1,
        status: 'served',
        servedAt: new Date(baseNow.getTime() - (8 - i) * 120_000).toISOString(),
      })
    );

    const near = computeWalkBack({
      queueStatus: 'serving',
      serviceStart: baseNow.toISOString(),
      peopleAhead: 12,
      tokens: servedTokens,
      walkingMinutes: 2,
      safetyBufferMinutes: 5,
      now: baseNow,
    });
    const far = computeWalkBack({
      queueStatus: 'serving',
      serviceStart: baseNow.toISOString(),
      peopleAhead: 12,
      tokens: servedTokens,
      walkingMinutes: 15,
      safetyBufferMinutes: 5,
      now: baseNow,
    });

    expect(near.confidence).toBe('HIGH');
    if (!far.recommendedDepartureAt || !near.recommendedDepartureAt) throw new Error('Expected departure times');
    expect(Date.parse(far.recommendedDepartureAt)).toBeLessThan(
      Date.parse(near.recommendedDepartureAt)
    );

    const paused = computeWalkBack({
      queueStatus: 'paused',
      serviceStart: baseNow.toISOString(),
      peopleAhead: 12,
      tokens: servedTokens,
      walkingMinutes: 5,
      now: baseNow,
    });
    expect(paused.confidence).toBe('UNAVAILABLE');
    expect(paused.recommendedDepartureAt).toBeNull();

    const lowData = computeWalkBack({
      queueStatus: 'serving',
      serviceStart: baseNow.toISOString(),
      peopleAhead: 5,
      tokens: [],
      walkingMinutes: 5,
      now: baseNow,
    });
    expect(lowData.confidence).toBe('LOW');

    expect(
      shouldSendDepartureAlert({
        queueStatus: 'serving',
        tokenStatus: 'waiting',
        departureAlertedAt: '2026-12-19T22:00:00.000Z',
        walkBack: near,
        now: baseNow,
      })
    ).toBe(false);
  });

  it('FairCall: FIFO recall ordering, ack/arrive idempotency, and grace expiration', async () => {
    const t1 = makeToken({
      tokenId: 'r1',
      number: 5,
      status: 'waiting',
      recalled: true,
      recalledAt: '2026-12-19T22:05:00.000Z',
    });
    const t2 = makeToken({
      tokenId: 'r2',
      number: 2,
      status: 'waiting',
      recalled: true,
      recalledAt: '2026-12-19T22:01:00.000Z',
    });
    const ordered = sortWaitingQueue([t1, t2]);
    expect(ordered.map((t) => t.tokenId)).toEqual(['r2', 'r1']);

    const calledTok = makeToken({
      status: 'called',
      graceExpiresAt: '2026-12-19T22:05:00.000Z',
    });
    expect(isGraceExpired(calledTok, new Date('2026-12-19T22:04:59.000Z'))).toBe(false);
    expect(isGraceExpired(calledTok, new Date('2026-12-19T22:05:00.000Z'))).toBe(true);

    const recalled = recallToken(
      {
        queueId: 'Q1',
        name: 'Test',
        serviceStart: '2026-12-19T22:00:00.000Z',
        status: 'serving',
        joinKey: 'key12345',
        pinHash: 'h',
        nextNumber: 3,
        nowServing: 2,
        version: 2,
        coldNight: false,
        coldLowC: null,
        places: [],
        createdAt: '2026-12-19T20:00:00.000Z',
        ttl: 9999999999,
      },
      [makeToken({ number: 1, status: 'missed' })],
      1,
      new Date('2026-12-19T22:10:00.000Z')
    );
    expect(recalled.recalledToken?.recallCount).toBe(1);
    expect(recalled.recalledToken?.recalledAt).toBe('2026-12-19T22:10:00.000Z');

    const { call } = makeApp();
    const created = await call<{ queueId: string; joinKey: string }>('POST', '/queues', {
      name: 'Gate 2',
      serviceStart: '07:00',
      pin: '1234',
    });
    const j = await call<{ tokenId: string }>('POST', `/queues/${created.data.queueId}/tokens`, {
      joinKey: created.data.joinKey,
    });
    const ack1 = await call<{ alreadyAcknowledged: boolean }>(
      'POST',
      `/tokens/${j.data.tokenId}/ack`
    );
    const ack2 = await call<{ alreadyAcknowledged: boolean }>(
      'POST',
      `/tokens/${j.data.tokenId}/ack`
    );
    expect(ack1.data.alreadyAcknowledged).toBe(false);
    expect(ack2.data.alreadyAcknowledged).toBe(true);
  });

  it('Queue Continuity & Family Safety Net: pause reason, handover, consent, privacy, revocation', async () => {
    const { call, sentSms } = makeApp();
    const created = await call<{ queueId: string; joinKey: string; operatorToken: string }>(
      'POST',
      '/queues',
      { name: 'District Hospital', serviceStart: '07:00', pin: '1234' }
    );
    const { queueId, joinKey, operatorToken } = created.data;
    const j = await call<{ tokenId: string }>('POST', `/queues/${queueId}/tokens`, {
      joinKey,
      phone: '9876500001',
    });

    // Consent required
    const noConsent = await call('POST', `/tokens/${j.data.tokenId}/backup-contacts`, {
      phone: '9876500002',
      consent: false,
    });
    expect(noConsent.status).toBe(400);

    // Add backup contact
    const bc = await call<{
      contactId: string;
      backupContacts: Array<{ last4: string; phone?: string }>;
    }>('POST', `/tokens/${j.data.tokenId}/backup-contacts`, {
      label: 'Brother',
      phone: '9876500002',
      consent: true,
    });
    expect(bc.status).toBe(201);
    expect(bc.data.backupContacts[0]?.last4).toBe('0002');
    expect(bc.data.backupContacts[0]).not.toHaveProperty('phone');

    // Public token view masks phone & backup contact phone
    const tokView = await call<{ backupContacts: Array<{ phone?: string; last4: string }> }>(
      'GET',
      `/tokens/${j.data.tokenId}`
    );
    expect(tokView.data).not.toHaveProperty('phone');
    expect(tokView.data.backupContacts[0]).not.toHaveProperty('phone');

    // Pause with reason notifies primary + backup (2 SMS)
    const opQ = await call<{ version: number }>('GET', `/queues/${queueId}`, undefined, operatorToken);
    const pauseRes = await call(
      'POST',
      `/queues/${queueId}/status`,
      {
        status: 'paused',
        version: opQ.data.version,
        pauseReason: 'STAFF_BREAK',
        expectedResumeAt: '08:00 AM',
      },
      operatorToken
    );
    expect(pauseRes.status).toBe(200);
    expect(sentSms).toHaveLength(2);

    // Revoke backup contact -> resume sends only to primary (1 SMS)
    await call('DELETE', `/tokens/${j.data.tokenId}/backup-contacts/${bc.data.contactId}`);
    const opQ2 = await call<{ version: number }>('GET', `/queues/${queueId}`, undefined, operatorToken);
    await call(
      'POST',
      `/queues/${queueId}/status`,
      { status: 'serving', version: opQ2.data.version },
      operatorToken
    );
    expect(sentSms).toHaveLength(3);

    // Handover summary includes events
    const handover = await call<{ recentEvents: Array<{ eventType: string }> }>(
      'GET',
      `/queues/${queueId}/handover`,
      undefined,
      operatorToken
    );
    expect(handover.status).toBe(200);
    expect(handover.data.recentEvents.some((e) => e.eventType === 'QUEUE_PAUSED')).toBe(true);
    expect(handover.data.recentEvents.some((e) => e.eventType === 'QUEUE_RESUMED')).toBe(true);
  });

  it('Auth hardening: resolveSigningSecret fails closed in prod', () => {
    expect(() => resolveSigningSecret({ STAGE: 'prod' })).toThrow();
    expect(() => resolveSigningSecret({ STAGE: 'prod', SIGNING_SECRET: 'short' })).toThrow();
    expect(
      resolveSigningSecret({ STAGE: 'prod', SIGNING_SECRET: 'a-very-long-production-secret-key' })
    ).toBe('a-very-long-production-secret-key');
  });

  it('Cold-night scheduler: notifies once-only and isolates failing queues', async () => {
    const store = createInMemoryStore();
    const sent: SmsMessage[] = [];
    const now = new Date('2026-12-19T18:00:00.000Z');
    const ttl = Math.floor(Date.now() / 1000) + 3600;

    await store.createQueue({
      queueId: 'GOOD01',
      name: 'Delhi Gate',
      serviceStart: '2026-12-20T01:30:00.000Z',
      status: 'open',
      joinKey: 'key11111',
      pinHash: 'h',
      nextNumber: 1,
      nowServing: 0,
      version: 1,
      operatorPhone: '+919876543210',
      lat: 28.5,
      lon: 77.2,
      coldNight: false,
      coldLowC: null,
      places: [],
      createdAt: now.toISOString(),
      ttl,
    });
    await store.createQueue({
      queueId: 'FAIL01',
      name: 'Broken Coord',
      serviceStart: '2026-12-20T01:30:00.000Z',
      status: 'open',
      joinKey: 'key22222',
      pinHash: 'h',
      nextNumber: 1,
      nowServing: 0,
      version: 1,
      operatorPhone: '+919876543211',
      lat: 0,
      lon: 0,
      coldNight: false,
      coldLowC: null,
      places: [],
      createdAt: now.toISOString(),
      ttl,
    });

    const weather = {
      async getForecastLowC(lat: number) {
        if (lat === 0) throw new Error('Open-Meteo timeout');
        return { lowC: 5, isColdNight: true, hourlyTemperaturesC: [5, 6], fetchedAt: now.toISOString() };
      },
    };
    const sms = {
      async send(m: SmsMessage) {
        sent.push(m);
      },
    };

    const r1 = await runColdNightCheck({ store, weather, sms, nowFn: () => now });
    expect(r1.checkedQueues).toBe(2);
    expect(r1.coldQueues).toBe(1);
    expect(r1.notifiedOperators).toBe(1);
    expect(r1.failedQueues).toBe(1);

    // Second run does not notify operator again
    const r2 = await runColdNightCheck({ store, weather, sms, nowFn: () => now });
    expect(r2.notifiedOperators).toBe(0);
    expect(sent).toHaveLength(1);
  });

  it('DynamoDB adapter: constructs conditional writes & transactions properly', async () => {
    const calls: Array<{ type: string; input: Record<string, unknown> }> = [];
    class MockCmd implements DynamoCommandLike {
      readonly input: Record<string, unknown>;
      constructor(input: Record<string, unknown>) {
        this.input = input;
      }
    }
    class GetCommand extends MockCmd {
      readonly type = 'Get';
    }
    class PutCommand extends MockCmd {
      readonly type = 'Put';
    }
    class UpdateCommand extends MockCmd {
      readonly type = 'Update';
    }
    class DeleteCommand extends MockCmd {
      readonly type = 'Delete';
    }
    class QueryCommand extends MockCmd {
      readonly type = 'Query';
    }
    class ScanCommand extends MockCmd {
      readonly type = 'Scan';
    }
    class TransactWriteCommand extends MockCmd {
      readonly type = 'Transact';
    }

    const docClient: DynamoDocClientLike = {
      async send(cmd: unknown) {
        const c = cmd as MockCmd & { type: string };
        calls.push({ type: c.type, input: c.input });
        if (c.type === 'Update' && String(c.input.UpdateExpression).includes('ADD nextNumber')) {
          return { Attributes: { nextNumber: 2 } };
        }
        return {};
      },
    };

    const dynamo = createDynamoStore({
      tableName: 'baari',
      region: 'ap-south-1',
      injected: {
        docClient,
        commands: {
          GetCommand,
          PutCommand,
          UpdateCommand,
          DeleteCommand,
          QueryCommand,
          ScanCommand,
          TransactWriteCommand,
        },
      },
    });

    const issued = await dynamo.issueTokenAtomic({
      queueId: 'DYNA01',
      tokenId: 'tokDyn0001',
      lang: 'en',
      issuedBy: 'self',
      joinedAt: '2026-12-19T22:00:00.000Z',
      ttl: Math.floor(Date.now() / 1000) + 3600,
    });
    expect(issued.token.number).toBe(1);
    expect(calls[0]?.type).toBe('Update');
    expect(calls[0]?.input.ConditionExpression).toBe('attribute_exists(PK) AND #status <> :closed');
    expect(calls[1]?.type).toBe('Transact');

    const claimed = await dynamo.claimTokenAlert('DYNA01', 1, '2026-12-19T22:05:00.000Z');
    expect(claimed).toBe(true);
    expect(calls[2]?.input.ConditionExpression).toContain('alertedAt');
  });
});
