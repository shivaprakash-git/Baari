import { describe, expect, it } from 'vitest';
import { createDynamoBaari3Store } from './store3Dynamo.js';
import { createSeedHospitals } from './store3.js';
import type { PulseObservation, VisitPassport } from './logic/index.js';

class Command {
  constructor(readonly input: Record<string, unknown>) {}
}

function fakeDatabase() {
  const rows = new Map<string, Record<string, unknown>>();
  const key = (item: Record<string, unknown>) => `${item.PK}|${item.SK}`;
  const client = {
    async send(command: unknown): Promise<Record<string, unknown>> {
      const input = (command as Command).input;
      if (input.Item) {
        const item = input.Item as Record<string, unknown>;
        if (input.ConditionExpression && rows.has(key(item))) {
          throw Object.assign(new Error('Already exists'), { name: 'ConditionalCheckFailedException' });
        }
        rows.set(key(item), structuredClone(item));
        return {};
      }
      if (input.KeyConditionExpression) {
        const values = input.ExpressionAttributeValues as Record<string, string>;
        return { Items: [...rows.values()].filter(r =>
          r.PK === values[':pk'] && (!values[':prefix'] || String(r.SK).startsWith(values[':prefix']))
        ) };
      }
      const k = key(input.Key as Record<string, unknown>);
      if (input.UpdateExpression) {
        const values = input.ExpressionAttributeValues as Record<string, number>;
        const current = rows.get(k) ?? { ...(input.Key as Record<string, unknown>), count: 0 };
        if (Number(current.count) >= Number(values[':limit'])) {
          throw Object.assign(new Error('Limit reached'), { name: 'ConditionalCheckFailedException' });
        }
        rows.set(k, { ...current, count: Number(current.count) + 1 });
        return {};
      }
      return { Item: rows.get(k) };
    },
  };
  const commands = { GetCommand: Command, PutCommand: Command, QueryCommand: Command, UpdateCommand: Command };
  return { client, commands };
}

describe('persistent Baari 3 store', () => {
  it('shares directory, reports, visits and quotas across store instances', async () => {
    const injected = fakeDatabase();
    const a = createDynamoBaari3Store({ tableName: 'test', injected });
    const b = createDynamoBaari3Store({ tableName: 'test', injected });
    const hospital = createSeedHospitals()[0];
    expect(hospital).toBeDefined();
    if (!hospital) throw new Error('Missing sample hospital');
    await a.upsertHospital(hospital);
    expect((await b.listHospitals())[0]?.hospitalId).toBe(hospital.hospitalId);
    const now = new Date();
    const observation: PulseObservation = {
      reportId: 'report1', hospitalId: hospital.hospitalId, category: 'QUEUE_SLOW',
      sourceType: 'OFFICIAL', createdAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 900000).toISOString(),
      idempotencyKey: 'official-1', ttl: Math.floor(now.getTime() / 1000) + 3600,
    };
    expect(await a.submitObservation(observation)).toEqual({ accepted: true, duplicate: false });
    expect(await b.submitObservation(observation)).toEqual({ accepted: false, duplicate: true });
    expect((await b.getPulseSnapshot(hospital.hospitalId, now)).officialStatus).toBe('QUEUE_SLOW');
    expect(await a.consumeMonthlyQuota('visits', 1, now)).toBe(true);
    expect(await b.consumeMonthlyQuota('visits', 1, now)).toBe(false);
    expect(await b.getMonthlyUsage('visits', now)).toBe(1);
    const visit: VisitPassport = {
      visitId: 'visit123', hospitalId: hospital.hospitalId, hospitalName: hospital.name,
      visitDate: now.toISOString().slice(0, 10), visitType: 'NEW', currentStage: 'REGISTRATION',
      applicableStages: ['REGISTRATION', 'CONSULTATION', 'COMPLETED'],
      stageStatuses: { REGISTRATION: 'IN_PROGRESS' }, transitionCount: 0,
      workflowStatus: 'RUNNING', createdAt: now.toISOString(), updatedAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 3600000).toISOString(), ttl: observation.ttl,
    };
    await a.createVisit(visit);
    expect(await b.getVisit(visit.visitId)).toEqual(visit);
    await b.appendVisitEvent({
      eventId: 'event1', visitId: visit.visitId, eventType: 'VISIT_CREATED',
      actorType: 'patient', timestamp: now.toISOString(), ttl: observation.ttl,
    });
    expect(await a.listVisitEvents(visit.visitId)).toHaveLength(1);
  });
});
