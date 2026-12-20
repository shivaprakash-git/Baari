import { describe, expect, it } from 'vitest';
import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from 'aws-lambda';
import { createInMemoryRateLimiter, issueOperatorToken } from './auth.js';
import { createInMemoryStore } from './db.js';
import { createAppHandler } from './handler.js';
import type { SmsMessage } from './sms.js';

const SECRET = 'test-signing-secret-1234567890';

function makeEvent(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
  sourceIp = '10.0.0.1'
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
        sourceIp,
        userAgent: 'vitest',
      },
      requestId: 'req-1',
      routeKey: '$default',
      stage: '$default',
      time: new Date().toUTCString(),
      timeEpoch: Date.now(),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    isBase64Encoded: false,
  };
}

function makeTestApp(options: { failSms?: boolean; coldLowC?: number; nowRef?: { value: Date } } = {}) {
  const sentSms: SmsMessage[] = [];
  const store = createInMemoryStore();
  const rateLimiter = createInMemoryRateLimiter();
  const nowRef = options.nowRef ?? { value: new Date('2026-12-19T18:00:00.000Z') };

  const handler = createAppHandler({
    store,
    sms: {
      async send(msg) {
        if (options.failSms) throw new Error('SNS outage');
        sentSms.push(msg);
      },
    },
    weather: {
      async getForecastLowC() {
        const lowC = options.coldLowC ?? 6;
        return {
          lowC,
          isColdNight: lowC <= 8,
          hourlyTemperaturesC: [lowC, lowC + 1, lowC + 2],
          fetchedAt: nowRef.value.toISOString(),
        };
      },
    },
    signingSecret: SECRET,
    allowedOrigins: ['http://localhost:5173', 'https://main.demo.amplifyapp.com'],
    publicBaseUrl: 'https://baari.example',
    rateLimiter,
    nowFn: () => nowRef.value,
  });

  async function call<T = Record<string, unknown>>(
    method: string,
    path: string,
    body?: unknown,
    authToken?: string,
    headers: Record<string, string> = {},
    sourceIp = '10.0.0.1'
  ): Promise<{ status: number; data: T; headers: Record<string, string | number | boolean> }> {
    const merged: Record<string, string> = { ...headers };
    if (authToken) merged.authorization = `Bearer ${authToken}`;
    const res = (await handler(makeEvent(method, path, body, merged, sourceIp))) as APIGatewayProxyStructuredResultV2;
    return {
      status: res.statusCode ?? 200,
      data: (res.body ? JSON.parse(res.body) : null) as T,
      headers: res.headers ?? {},
    };
  }

  return { call, sentSms, store, nowRef };
}

describe('Baari API integration tests (in-memory store)', () => {
  it('runs the full PRD P0 loop: create -> join x2 -> issue -> alerts once -> double tap -> missed -> recall -> pause -> close', async () => {
    const { call, sentSms, nowRef } = makeTestApp();

    // 1. Create queue
    const created = await call<{ queueId: string; joinKey: string; operatorToken: string }>(
      'POST',
      '/queues',
      {
        name: 'District Hospital, Gate 2',
        serviceStart: '07:00',
        pin: '4321',
        operatorPhone: '9876543210',
        lat: 28.5672,
        lon: 77.21,
        places: [{ name: 'Gate 2 Shelter', walkingMinutes: 3, note: 'Warm mats' }],
      },
      undefined,
      { origin: 'https://main.demo.amplifyapp.com' }
    );
    expect(created.status).toBe(201);
    expect(created.headers['access-control-allow-origin']).toBe('https://main.demo.amplifyapp.com');
    const { queueId, joinKey, operatorToken } = created.data;
    expect(queueId).toMatch(/^[A-Z2-9]{6}$/);
    expect(joinKey).toHaveLength(8);

    // 2. Public GET /queues/{id} leaks NO phone, pinHash, or joinKey
    const pubQ = await call('GET', `/queues/${queueId}`);
    expect(pubQ.status).toBe(200);
    expect(pubQ.data).not.toHaveProperty('pinHash');
    expect(pubQ.data).not.toHaveProperty('joinKey');
    expect(pubQ.data).not.toHaveProperty('operatorPhone');

    // 3. Wrong joinKey -> 403
    const badJoin = await call('POST', `/queues/${queueId}/tokens`, { joinKey: 'WRONGKEY' });
    expect(badJoin.status).toBe(403);
    expect(badJoin.data).toMatchObject({ error: 'BAD_JOIN_KEY' });

    // 4. Two families join -> consecutive numbers #1, #2; repeat phone returns same token
    const j1 = await call<{ tokenId: string; number: number; alreadyJoined: boolean }>(
      'POST',
      `/queues/${queueId}/tokens`,
      { joinKey, name: 'Meera', phone: '9876500001', lang: 'en' }
    );
    expect(j1.status).toBe(201);
    expect(j1.data.number).toBe(1);
    expect(j1.data.alreadyJoined).toBe(false);

    const j1RepeatPhone = await call<{ tokenId: string; number: number; alreadyJoined: boolean }>(
      'POST',
      `/queues/${queueId}/tokens`,
      { joinKey, phone: '+91 98765 00001' }
    );
    expect(j1RepeatPhone.status).toBe(200);
    expect(j1RepeatPhone.data.tokenId).toBe(j1.data.tokenId);
    expect(j1RepeatPhone.data.alreadyJoined).toBe(true);

    const j2 = await call<{ tokenId: string; number: number }>(
      'POST',
      `/queues/${queueId}/tokens`,
      { joinKey, name: 'Ramesh', phone: '9876500002', lang: 'hi' }
    );
    expect(j2.status).toBe(201);
    expect(j2.data.number).toBe(2);

    // Repeat device tokenId returns same token
    const j2RepeatDevice = await call<{ tokenId: string; alreadyJoined: boolean }>(
      'POST',
      `/queues/${queueId}/tokens`,
      { joinKey, existingTokenId: j2.data.tokenId }
    );
    expect(j2RepeatDevice.status).toBe(200);
    expect(j2RepeatDevice.data.tokenId).toBe(j2.data.tokenId);
    expect(j2RepeatDevice.data.alreadyJoined).toBe(true);

    // 5. Operator issues paper slip #3 with optional phone
    const issued = await call<{ tokenId: string; number: number }>(
      'POST',
      `/queues/${queueId}/tokens/issue`,
      { name: 'Walk-in', phone: '9876500003', lang: 'en' },
      operatorToken
    );
    expect(issued.status).toBe(201);
    expect(issued.data.number).toBe(3);

    // No alert sent before serving starts
    expect(sentSms).toHaveLength(0);

    // Public token view leaks NO phone, pinHash, or joinKey
    const t2Before = await call('GET', `/tokens/${j2.data.tokenId}`);
    expect(t2Before.status).toBe(200);
    expect(t2Before.data).not.toHaveProperty('phone');
    expect(t2Before.data).not.toHaveProperty('pinHash');
    expect(t2Before.data).not.toHaveProperty('joinKey');

    // 6. Operator logs in with PIN -> returns joinKey too
    const login = await call<{ operatorToken: string; joinKey: string }>(
      'POST',
      `/queues/${queueId}/login`,
      { pin: '4321' }
    );
    expect(login.status).toBe(200);
    expect(login.data.joinKey).toBe(joinKey);

    const opState1 = await call<{ version: number }>('GET', `/queues/${queueId}`, undefined, login.data.operatorToken);
    const vStart = opState1.data.version;

    // 7. Double Call next with SAME version: first advances (#1 called, #2 & #3 alerted), second returns 409
    nowRef.value = new Date('2026-12-20T01:30:00.000Z');
    const [n1, n1Dup] = await Promise.all([
      call<{ nowServing: number; version: number; alertedTokenIds: string[] }>(
        'POST',
        `/queues/${queueId}/next`,
        { version: vStart },
        operatorToken
      ),
      call<{ error: string }>(
        'POST',
        `/queues/${queueId}/next`,
        { version: vStart },
        operatorToken
      ),
    ]);
    expect(n1.status).toBe(200);
    expect(n1.data.nowServing).toBe(1);
    expect(n1Dup.status).toBe(409);
    expect(n1Dup.data.error).toBe('VERSION_CONFLICT');
    // Alerts sent once for #2 (Hindi Latin SMS) and #3 (English SMS)
    expect(sentSms).toHaveLength(2);
    expect(sentSms.some((m) => m.body.includes('Ab lagbhag 1 log aage hain'))).toBe(true);
    expect(sentSms.some((m) => m.body.includes('Please come to the gate now.'))).toBe(true);

    // 8. Not here marks #1 missed and calls #2; alerts do NOT re-fire for #3
    const missed = await call<{ nowServing: number; version: number; alertedTokenIds: string[] }>(
      'POST',
      `/queues/${queueId}/missed`,
      { version: n1.data.version },
      operatorToken
    );
    expect(missed.status).toBe(200);
    expect(missed.data.nowServing).toBe(2);
    expect(missed.data.alertedTokenIds).toEqual([]);
    expect(sentSms).toHaveLength(2);

    const t1View = await call<{ displayState: string }>('GET', `/tokens/${j1.data.tokenId}`);
    expect(t1View.data.displayState).toBe('missed');

    // 9. Recall #1 -> served next before #3
    const recalled = await call<{ version: number }>(
      'POST',
      `/queues/${queueId}/recall`,
      { number: 1, version: missed.data.version },
      operatorToken
    );
    expect(recalled.status).toBe(200);

    const nextAfterRecall = await call<{ nowServing: number; version: number }>(
      'POST',
      `/queues/${queueId}/next`,
      { version: recalled.data.version },
      operatorToken
    );
    expect(nextAfterRecall.status).toBe(200);
    expect(nextAfterRecall.data.nowServing).toBe(1);

    // 10. Pause hides estimate on #3
    const paused = await call('POST', `/queues/${queueId}/status`, {
      status: 'paused',
      version: nextAfterRecall.data.version,
    }, operatorToken);
    expect(paused.status).toBe(200);

    const t3Paused = await call<{ displayState: string; estimateUnavailableReason: string; estimatedLabel: string | null }>(
      'GET',
      `/tokens/${issued.data.tokenId}`
    );
    expect(t3Paused.data.displayState).toBe('paused');
    expect(t3Paused.data.estimateUnavailableReason).toBe('paused');
    expect(t3Paused.data.estimatedLabel).toBeNull();

    // 11. Close refuses new tokens (409)
    const opBeforeClose = await call<{ version: number }>('GET', `/queues/${queueId}`, undefined, operatorToken);
    const closed = await call('POST', `/queues/${queueId}/status`, {
      status: 'closed',
      version: opBeforeClose.data.version,
    }, operatorToken);
    expect(closed.status).toBe(200);

    const lateJoin = await call('POST', `/queues/${queueId}/tokens`, { joinKey });
    expect(lateJoin.status).toBe(409);
    expect(lateJoin.data).toMatchObject({ error: 'QUEUE_CLOSED' });
  });

  it('cold-check turns on coldNight for a Delhi queue and alerts operator once', async () => {
    const { call, sentSms } = makeTestApp({ coldLowC: 6 });
    const created = await call<{ queueId: string; operatorToken: string }>('POST', '/queues', {
      name: 'AIIMS Delhi Gate 2',
      serviceStart: '07:00',
      pin: '1234',
      operatorPhone: '9876543210',
      lat: 28.5672,
      lon: 77.21,
    });

    const c1 = await call<{ coldNight: boolean; coldLowC: number; banner: string; notifiedOperator: boolean }>(
      'POST',
      `/queues/${created.data.queueId}/cold-check`,
      undefined,
      created.data.operatorToken
    );
    expect(c1.status).toBe(200);
    expect(c1.data.coldNight).toBe(true);
    expect(c1.data.coldLowC).toBe(6);
    expect(c1.data.banner).toBe('Cold night: low of 6 °C. Wait indoors. Your number holds your place.');
    expect(c1.data.notifiedOperator).toBe(true);
    expect(sentSms).toHaveLength(1);

    // Second check does NOT re-text operator
    const c2 = await call<{ notifiedOperator: boolean }>(
      'POST',
      `/queues/${created.data.queueId}/cold-check`,
      undefined,
      created.data.operatorToken
    );
    expect(c2.data.notifiedOperator).toBe(false);
    expect(sentSms).toHaveLength(1);
  });

  it('SMS failure never blocks Call next', async () => {
    const { call } = makeTestApp({ failSms: true });
    const created = await call<{ queueId: string; joinKey: string; operatorToken: string }>('POST', '/queues', {
      name: 'Test Hospital',
      serviceStart: '07:00',
      pin: '1234',
    });
    await call('POST', `/queues/${created.data.queueId}/tokens`, { joinKey: created.data.joinKey, phone: '9876500011' });
    await call('POST', `/queues/${created.data.queueId}/tokens`, { joinKey: created.data.joinKey, phone: '9876500012' });
    const q = await call<{ version: number }>('GET', `/queues/${created.data.queueId}`, undefined, created.data.operatorToken);
    const next = await call<{ nowServing: number }>('POST', `/queues/${created.data.queueId}/next`, { version: q.data.version }, created.data.operatorToken);
    expect(next.status).toBe(200);
    expect(next.data.nowServing).toBe(1);
  });

  it('enforces auth, validation, expired token rejection, and /login rate limit', async () => {
    const { call, nowRef } = makeTestApp();
    const created = await call<{ queueId: string }>('POST', '/queues', {
      name: 'Auth Hospital',
      serviceStart: '07:00',
      pin: '5678',
    });
    const qid = created.data.queueId;

    // Bad JSON / validation
    expect((await call('POST', '/queues', { name: 'x', serviceStart: '07:00', pin: '12' })).status).toBe(400);
    expect((await call('GET', '/tokens/doesNotExist')).status).toBe(404);
    expect((await call('POST', `/queues/${qid}/next`, { version: 1 })).status).toBe(401);

    // Expired bearer token rejected
    const expired = issueOperatorToken(qid, SECRET, nowRef.value.getTime() - 25 * 3600 * 1000);
    expect((await call('POST', `/queues/${qid}/next`, { version: 1 }, expired)).status).toBe(401);

    // 5 wrong PIN attempts allowed (401), 6th rate-limited (429)
    for (let i = 0; i < 5; i += 1) {
      const r = await call('POST', `/queues/${qid}/login`, { pin: '0000' }, undefined, {}, '10.0.0.99');
      expect(r.status).toBe(401);
    }
    const locked = await call('POST', `/queues/${qid}/login`, { pin: '5678' }, undefined, {}, '10.0.0.99');
    expect(locked.status).toBe(429);
  });

  it('exposes GET /queues/{id}/tokens only to authenticated operator and tracks alertDelivery without leaking PII on public endpoints', async () => {
    const { call } = makeTestApp({ failSms: false });
    const created = await call<{ queueId: string; joinKey: string; operatorToken: string }>('POST', '/queues', {
      name: 'Privacy Hospital',
      serviceStart: '07:00',
      pin: '2468',
    });
    const { queueId, joinKey, operatorToken } = created.data;

    const jPhone = await call<{ tokenId: string; number: number }>('POST', `/queues/${queueId}/tokens`, {
      joinKey,
      name: 'Asha',
      phone: '9876543210',
      lang: 'hi',
    });
    const jNoPhone = await call<{ tokenId: string; number: number }>('POST', `/queues/${queueId}/tokens`, {
      joinKey,
      name: 'Ravi',
      lang: 'en',
    });

    // Unauthenticated request to operator token list -> 401
    expect((await call('GET', `/queues/${queueId}/tokens`)).status).toBe(401);

    // Public token views report safe `hasPhone` boolean and NEVER leak phone / pinHash / joinKey
    const vPhone = await call<Record<string, unknown>>('GET', `/tokens/${jPhone.data.tokenId}`);
    expect(vPhone.data.hasPhone).toBe(true);
    expect(vPhone.data).not.toHaveProperty('phone');
    expect(vPhone.data).not.toHaveProperty('pinHash');
    expect(vPhone.data).not.toHaveProperty('joinKey');

    const vNoPhone = await call<Record<string, unknown>>('GET', `/tokens/${jNoPhone.data.tokenId}`);
    expect(vNoPhone.data.hasPhone).toBe(false);

    // Start serving -> token #2 (no phone) gets alertDelivery = 'no_phone'
    await call('POST', `/queues/${queueId}/next`, { version: 3 }, operatorToken);
    const opList = await call<{
      placeName: string;
      tokens: Array<{ number: number; phone?: string; alertDelivery: string }>;
    }>('GET', `/queues/${queueId}/tokens`, undefined, operatorToken);
    expect(opList.status).toBe(200);
    expect(opList.data.placeName).toBe('Privacy Hospital');
    expect(opList.data.tokens.find((t) => t.number === 1)?.phone).toBe('+919876543210');
    expect(opList.data.tokens.find((t) => t.number === 2)?.alertDelivery).toBe('no_phone');
  });
});
