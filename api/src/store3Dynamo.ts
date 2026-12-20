import type { HospitalProfile, PulseObservation, VisitEvent, VisitPassport } from './logic/index.js';
import { aggregatePulseSnapshot } from './logic/index.js';
import { createBaari3InMemoryStore, createSeedHospitals, type Baari3Store } from './store3.js';
import type { DynamoDocClientLike } from './dynamoDb.js';
import { DynamoDBClient } from '@aws-sdk/client-dynamodb';
import { DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } from '@aws-sdk/lib-dynamodb';

export type AsyncBaari3Store = {
  [K in keyof Baari3Store]: (...args: Parameters<Baari3Store[K]>) => Promise<ReturnType<Baari3Store[K]>>;
};

type Command = new (input: Record<string, unknown>) => unknown;
type Commands = Record<'GetCommand' | 'PutCommand' | 'QueryCommand' | 'UpdateCommand', Command>;

function conditionalFailure(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'name' in error &&
    error.name === 'ConditionalCheckFailedException';
}

/** Durable hospital, observation and visit records in the shared application table. */
export function createDynamoBaari3Store(options: {
  tableName: string;
  region?: string;
  injected?: { client: DynamoDocClientLike; commands: Commands };
  seedDemo?: boolean;
}): AsyncBaari3Store {
  let connection: Promise<{ client: DynamoDocClientLike; commands: Commands }> | undefined;
  async function connect() {
    if (options.injected) return options.injected;
    if (!connection) connection = (async () => {
      const client = DynamoDBDocumentClient.from(new DynamoDBClient({ region: options.region ?? 'ap-south-1' }),
        { marshallOptions: { removeUndefinedValues: true } }) as unknown as DynamoDocClientLike;
      return { client, commands: { GetCommand, PutCommand, QueryCommand, UpdateCommand } as unknown as Commands };
    })();
    return connection;
  }
  async function send(command: keyof Commands, input: Record<string, unknown>) {
    const { client, commands } = await connect();
    return client.send(new commands[command]({ TableName: options.tableName, ...input }));
  }
  async function get(pk: string, sk = 'META') {
    return (await send('GetCommand', { Key: { PK: pk, SK: sk }, ConsistentRead: true })).Item as Record<string, unknown> | undefined;
  }
  async function put(pk: string, sk: string, value: unknown, extra: Record<string, unknown> = {}) {
    await send('PutCommand', { Item: { PK: pk, SK: sk, value, ...extra } });
  }
  async function query(pk: string, prefix?: string) {
    const items: Record<string, unknown>[] = [];
    let cursor: unknown;
    do {
      const result = await send('QueryCommand', {
        KeyConditionExpression: prefix ? 'PK = :pk AND begins_with(SK, :prefix)' : 'PK = :pk',
        ExpressionAttributeValues: { ':pk': pk, ...(prefix ? { ':prefix': prefix } : {}) },
        ConsistentRead: true,
        ...(cursor ? { ExclusiveStartKey: cursor } : {}),
      });
      items.push(...((result.Items as Record<string, unknown>[] | undefined) ?? []));
      cursor = result.LastEvaluatedKey;
    } while (cursor);
    return items;
  }
  const demo = options.seedDemo ? createSeedHospitals() : [];
  async function observations(id: string) {
    return (await query('H#' + id, 'OBS#')).map(i => i.value as PulseObservation)
      .filter(o => o.ttl > Math.floor(Date.now() / 1000));
  }
  async function snapshot(id: string, now = new Date()) {
    return aggregatePulseSnapshot(id, await observations(id), now);
  }
  async function increment(pk: string, limit: number, ttl: number) {
    if (limit <= 0) return false;
    try {
      await send('UpdateCommand', {
        Key: { PK: pk, SK: 'META' },
        UpdateExpression: 'SET #ttl = :ttl ADD #count :one',
        ConditionExpression: 'attribute_not_exists(#count) OR #count < :limit',
        ExpressionAttributeNames: { '#count': 'count', '#ttl': 'ttl' },
        ExpressionAttributeValues: { ':one': 1, ':limit': limit, ':ttl': ttl },
      });
      return true;
    } catch (error) {
      if (conditionalFailure(error)) return false;
      throw error;
    }
  }
  function month(now: Date) { return now.toISOString().slice(0, 7); }
  return {
    async listHospitals() {
      const stored = (await query('HOSPITALS', 'H#')).map(i => i.value as HospitalProfile);
      const byId = new Map(demo.map(h => [h.hospitalId, h]));
      for (const h of stored) byId.set(h.hospitalId, h);
      return [...byId.values()];
    },
    async getHospital(id) {
      const item = await get('HOSPITALS', 'H#' + id);
      return (item?.value as HospitalProfile | undefined) ?? demo.find(h => h.hospitalId === id) ?? null;
    },
    async upsertHospital(h) { await put('HOSPITALS', 'H#' + h.hospitalId, h); },
    async submitObservation(o) {
      try {
        await send('PutCommand', {
          Item: { PK: 'H#' + o.hospitalId, SK: 'OBS#' + o.idempotencyKey, value: o, ttl: o.ttl },
          ConditionExpression: 'attribute_not_exists(PK)',
        });
        return { accepted: true, duplicate: false };
      } catch (error) {
        if (conditionalFailure(error)) return { accepted: false, duplicate: true };
        throw error;
      }
    },
    listObservations: observations,
    refreshPulseSnapshot: snapshot,
    getPulseSnapshot: snapshot,
    async refreshAllPulseSnapshots(now) {
      const hospitals = await this.listHospitals();
      for (const h of hospitals) await snapshot(h.hospitalId, now);
      return hospitals.length;
    },
    async createVisit(v) { await put('VISIT#' + v.visitId, 'META', v, { ttl: v.ttl }); },
    async getVisit(id) {
      const v = (await get('VISIT#' + id))?.value as VisitPassport | undefined;
      return v && v.ttl > Math.floor(Date.now() / 1000) ? v : null;
    },
    async updateVisit(v) { await put('VISIT#' + v.visitId, 'META', v, { ttl: v.ttl }); },
    async appendVisitEvent(e) { await put('VISIT#' + e.visitId, 'EV#' + e.timestamp + '#' + e.eventId, e, { ttl: e.ttl }); },
    async listVisitEvents(id) {
      return (await query('VISIT#' + id, 'EV#')).map(i => i.value as VisitEvent)
        .filter(e => e.ttl > Math.floor(Date.now() / 1000))
        .sort((a, b) => b.timestamp.localeCompare(a.timestamp));
    },
    async consumeMonthlyQuota(metric, limit, now = new Date()) {
      return increment('QUOTA#' + metric + '#' + month(now), limit, Math.floor(now.getTime() / 1000) + 90 * 86400);
    },
    async getMonthlyUsage(metric, now = new Date()) {
      return Number((await get('QUOTA#' + metric + '#' + month(now)))?.count ?? 0);
    },
    async allowHourlyClientReport(hash, limit, now = new Date()) {
      const hour = Math.floor(now.getTime() / 3600000);
      return increment('HOUR#' + hash + '#' + hour, limit, (hour + 2) * 3600);
    },
  };
}

export function createBaari3Store(): AsyncBaari3Store {
  if (['dynamo', 'dynamodb'].includes((process.env.STORAGE_ADAPTER ?? '').toLowerCase())) {
    return createDynamoBaari3Store({
      tableName: process.env.TABLE_NAME ?? 'baari',
      region: process.env.AWS_REGION ?? 'ap-south-1',
      seedDemo: process.env.BAARI_SEED_DEMO === 'true',
    });
  }
  const memory = createBaari3InMemoryStore(true);
  if (process.env.BAARI_SAMPLE_DATA === 'true') {
    const now = new Date();
    const expiresAt = new Date(now.getTime() + 900000).toISOString();
    const ttl = Math.floor(now.getTime() / 1000) + 48 * 3600;
    const samples = [
      ['demo-aiims-delhi', 'REGISTRATION_OPEN', 'OFFICIAL'],
      ['demo-aiims-delhi', 'QUEUE_MOVING', 'COMMUNITY'],
      ['demo-aiims-delhi', 'QUEUE_MOVING', 'COMMUNITY'],
      ['demo-aiims-delhi', 'QUEUE_MOVING', 'COMMUNITY'],
      ['demo-safdarjung', 'REGISTRATION_DELAYED', 'OFFICIAL'],
      ['demo-safdarjung', 'WAITING_AREA_AVAILABLE', 'COMMUNITY'],
    ] as const;
    samples.forEach(([hospitalId, category, sourceType], index) => memory.submitObservation({
      reportId: `sample-${index}`, hospitalId, category, sourceType,
      createdAt: now.toISOString(), expiresAt, ttl, idempotencyKey: `sample-${index}`,
    }));
  }
  return Object.fromEntries(Object.entries(memory).map(([key, fn]) =>
    [key, async (...args: unknown[]) => (fn as (...args: unknown[]) => unknown).apply(memory, args)]
  )) as AsyncBaari3Store;
}
