import {
  isItemExpired,
  StoreError,
  type BaariStore,
  type IssueTokenParams,
  type IssueTokenResult,
  type QueueWithColdMeta,
  type TokenUpdatePatch,
} from './db.js';
import type { AlertDeliveryStatus, QueueEvent, Token, WaitSpot } from './types.js';

export interface DynamoCommandLike {
  readonly input: Record<string, unknown>;
}

export interface DynamoDocClientLike {
  send(command: unknown): Promise<Record<string, unknown>>;
}

interface DynamicDynamoModules {
  DynamoDBClient: new (cfg: { region: string }) => unknown;
  DynamoDBDocumentClient: {
    from(client: unknown, options?: { marshallOptions?: { removeUndefinedValues?: boolean } }): DynamoDocClientLike;
  };
  GetCommand: new (input: Record<string, unknown>) => DynamoCommandLike;
  PutCommand: new (input: Record<string, unknown>) => DynamoCommandLike;
  UpdateCommand: new (input: Record<string, unknown>) => DynamoCommandLike;
  DeleteCommand: new (input: Record<string, unknown>) => DynamoCommandLike;
  QueryCommand: new (input: Record<string, unknown>) => DynamoCommandLike;
  ScanCommand: new (input: Record<string, unknown>) => DynamoCommandLike;
  TransactWriteCommand: new (input: Record<string, unknown>) => DynamoCommandLike;
}

function qPk(queueId: string): string {
  return `Q#${queueId}`;
}

function tokenSk(number: number): string {
  return `T#${String(number).padStart(5, '0')}`;
}

function phoneSk(phone: string): string {
  return `PH#${phone}`;
}

function spotSk(spotId: string): string {
  return `WS#${spotId}`;
}

function eventSk(timestamp: string, eventId: string): string {
  return `EV#${timestamp}#${eventId}`;
}

function isConditionalCheckError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: string; CancellationReasons?: Array<{ Code?: string }> };
  if (e.name === 'ConditionalCheckFailedException') return true;
  if (e.name === 'TransactionCanceledException') {
    return (e.CancellationReasons ?? []).some((r) => r.Code === 'ConditionalCheckFailed');
  }
  return false;
}

/**
 * Production single-table DynamoDB implementation of BaariStore.
 *
 * Uses dynamic imports of `@aws-sdk/client-dynamodb` and `@aws-sdk/lib-dynamodb`
 * so the Lambda bundle stays small (`external: ['@aws-sdk/*']`) and local dev/tests
 * run with zero AWS dependencies installed. Also accepts injected `docClient` + `commands`
 * for unit testing conditional writes and transactions offline.
 */
export function createDynamoStore(options: {
  tableName: string;
  region?: string;
  injected?: {
    docClient: DynamoDocClientLike;
    commands: Pick<
      DynamicDynamoModules,
      | 'GetCommand'
      | 'PutCommand'
      | 'UpdateCommand'
      | 'DeleteCommand'
      | 'QueryCommand'
      | 'ScanCommand'
      | 'TransactWriteCommand'
    >;
  };
}): BaariStore {
  const { tableName } = options;
  const region = options.region || process.env.AWS_REGION || 'ap-south-1';

  let cached: {
    docClient: DynamoDocClientLike;
    commands: Pick<
      DynamicDynamoModules,
      | 'GetCommand'
      | 'PutCommand'
      | 'UpdateCommand'
      | 'DeleteCommand'
      | 'QueryCommand'
      | 'ScanCommand'
      | 'TransactWriteCommand'
    >;
  } | null = options.injected ?? null;

  async function ensureClient() {
    if (cached) return cached;
    const baseName = '@aws-sdk/client-dynamodb';
    const docName = '@aws-sdk/lib-dynamodb';
    const baseMod = (await import(baseName)) as Pick<DynamicDynamoModules, 'DynamoDBClient'>;
    const docMod = (await import(docName)) as Omit<DynamicDynamoModules, 'DynamoDBClient'>;
    const rawClient = new baseMod.DynamoDBClient({ region });
    const docClient = docMod.DynamoDBDocumentClient.from(rawClient, {
      marshallOptions: { removeUndefinedValues: true },
    });
    cached = {
      docClient,
      commands: {
        GetCommand: docMod.GetCommand,
        PutCommand: docMod.PutCommand,
        UpdateCommand: docMod.UpdateCommand,
        DeleteCommand: docMod.DeleteCommand,
        QueryCommand: docMod.QueryCommand,
        ScanCommand: docMod.ScanCommand,
        TransactWriteCommand: docMod.TransactWriteCommand,
      },
    };
    return cached;
  }

  function stripKeys<T>(item: Record<string, unknown>): T {
    const copy = { ...item };
    delete copy.PK;
    delete copy.SK;
    delete copy.GSI1PK;
    delete copy.GSI1SK;
    delete copy.itemType;
    return copy as T;
  }

  return {
    async createQueue(queue: QueueWithColdMeta) {
      const { docClient, commands } = await ensureClient();
      await docClient.send(
        new commands.PutCommand({
          TableName: tableName,
          Item: {
            PK: qPk(queue.queueId),
            SK: 'META',
            itemType: 'QUEUE',
            ...queue,
          },
          ConditionExpression: 'attribute_not_exists(PK)',
        })
      );
    },

    async getQueue(queueId: string) {
      const { docClient, commands } = await ensureClient();
      const res = await docClient.send(
        new commands.GetCommand({
          TableName: tableName,
          Key: { PK: qPk(queueId), SK: 'META' },
        })
      );
      const item = res.Item as Record<string, unknown> | undefined;
      if (!item) return null;
      const q = stripKeys<QueueWithColdMeta>(item);
      if (isItemExpired(q.ttl)) return null;
      return q;
    },

    async listOpenQueuesWithLocation() {
      const { docClient, commands } = await ensureClient();
      const out: QueueWithColdMeta[] = [];
      let lastKey: unknown;
      do {
        const res = await docClient.send(
          new commands.ScanCommand({
            TableName: tableName,
            FilterExpression:
              'SK = :meta AND #status = :open AND attribute_exists(lat) AND attribute_exists(lon)',
            ExpressionAttributeNames: { '#status': 'status' },
            ExpressionAttributeValues: { ':meta': 'META', ':open': 'open' },
            ExclusiveStartKey: lastKey,
          })
        );
        const items = (res.Items as Array<Record<string, unknown>> | undefined) ?? [];
        for (const item of items) {
          const q = stripKeys<QueueWithColdMeta>(item);
          if (!isItemExpired(q.ttl) && typeof q.lat === 'number' && typeof q.lon === 'number') {
            out.push(q);
          }
        }
        lastKey = res.LastEvaluatedKey;
      } while (lastKey);
      return out;
    },

    async issueTokenAtomic(params: IssueTokenParams): Promise<IssueTokenResult> {
      const { docClient, commands } = await ensureClient();

      // 1. Check phone lock first for idempotent re-join (returns existing active token)
      if (params.phone) {
        const lockRes = await docClient.send(
          new commands.GetCommand({
            TableName: tableName,
            Key: { PK: qPk(params.queueId), SK: phoneSk(params.phone) },
          })
        );
        const lock = lockRes.Item as { tokenId?: string; ttl?: number } | undefined;
        if (lock?.tokenId && !isItemExpired(lock.ttl)) {
          const existing = await this.getTokenById(lock.tokenId);
          if (existing && existing.queueId === params.queueId) {
            return { token: existing, alreadyJoined: true };
          }
        }
      }

      // 2. Atomic increment of nextNumber conditional on status != 'closed'
      let allocatedNumber: number;
      try {
        const upd = await docClient.send(
          new commands.UpdateCommand({
            TableName: tableName,
            Key: { PK: qPk(params.queueId), SK: 'META' },
            UpdateExpression: 'SET #v = #v + :one ADD nextNumber :one',
            ConditionExpression: 'attribute_exists(PK) AND #status <> :closed',
            ExpressionAttributeNames: { '#status': 'status', '#v': 'version' },
            ExpressionAttributeValues: { ':one': 1, ':closed': 'closed' },
            ReturnValues: 'ALL_NEW',
          })
        );
        const attrs = upd.Attributes as { nextNumber?: number } | undefined;
        allocatedNumber = (attrs?.nextNumber ?? 2) - 1;
      } catch (err) {
        if (isConditionalCheckError(err)) {
          const q = await this.getQueue(params.queueId);
          if (!q) throw new StoreError('NOT_FOUND', 'Queue not found.');
          throw new StoreError('QUEUE_CLOSED', 'This queue is closed.');
        }
        throw err;
      }

      const token: Token = {
        tokenId: params.tokenId,
        queueId: params.queueId,
        number: allocatedNumber,
        status: 'waiting',
        recalled: false,
        name: params.name,
        phone: params.phone,
        lang: params.lang,
        issuedBy: params.issuedBy,
        joinedAt: params.joinedAt,
        calledAt: null,
        servedAt: null,
        alertedAt: null,
        alertDelivery: params.phone ? 'pending' : 'no_phone',
        ttl: params.ttl,
      };

      const transactItems: Array<Record<string, unknown>> = [
        {
          Put: {
            TableName: tableName,
            Item: {
              PK: qPk(params.queueId),
              SK: tokenSk(allocatedNumber),
              GSI1PK: `TOKEN#${params.tokenId}`,
              GSI1SK: 'META',
              itemType: 'TOKEN',
              ...token,
            },
            ConditionExpression: 'attribute_not_exists(PK)',
          },
        },
      ];

      if (params.phone) {
        transactItems.push({
          Put: {
            TableName: tableName,
            Item: {
              PK: qPk(params.queueId),
              SK: phoneSk(params.phone),
              itemType: 'PHONE_LOCK',
              tokenId: params.tokenId,
              ttl: params.ttl,
            },
            ConditionExpression: 'attribute_not_exists(PK)',
          },
        });
      }

      try {
        await docClient.send(new commands.TransactWriteCommand({ TransactItems: transactItems }));
      } catch (err) {
        if (params.phone && isConditionalCheckError(err)) {
          const lockRes = await docClient.send(
            new commands.GetCommand({
              TableName: tableName,
              Key: { PK: qPk(params.queueId), SK: phoneSk(params.phone) },
            })
          );
          const lock = lockRes.Item as { tokenId?: string } | undefined;
          if (lock?.tokenId) {
            const existing = await this.getTokenById(lock.tokenId);
            if (existing) return { token: existing, alreadyJoined: true };
          }
        }
        throw err;
      }

      return { token, alreadyJoined: false };
    },

    async listQueueTokens(queueId: string) {
      const { docClient, commands } = await ensureClient();
      const out: Token[] = [];
      let lastKey: unknown;
      do {
        const res = await docClient.send(
          new commands.QueryCommand({
            TableName: tableName,
            KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
            ExpressionAttributeValues: { ':pk': qPk(queueId), ':prefix': 'T#' },
            ExclusiveStartKey: lastKey,
          })
        );
        const items = (res.Items as Array<Record<string, unknown>> | undefined) ?? [];
        for (const item of items) {
          const t = stripKeys<Token>(item);
          if (!isItemExpired(t.ttl)) out.push(t);
        }
        lastKey = res.LastEvaluatedKey;
      } while (lastKey);
      return out.sort((a, b) => a.number - b.number);
    },

    async getTokenById(tokenId: string) {
      const { docClient, commands } = await ensureClient();
      const res = await docClient.send(
        new commands.QueryCommand({
          TableName: tableName,
          IndexName: 'GSI1',
          KeyConditionExpression: 'GSI1PK = :pk',
          ExpressionAttributeValues: { ':pk': `TOKEN#${tokenId}` },
          Limit: 1,
        })
      );
      const item = (res.Items as Array<Record<string, unknown>> | undefined)?.[0];
      if (!item) return null;
      const t = stripKeys<Token>(item);
      if (isItemExpired(t.ttl)) return null;
      return t;
    },

    async commitQueueTransition({ queueId, expectedVersion, nextQueue, updatedTokens, events }) {
      const { docClient, commands } = await ensureClient();
      const transactItems: Array<Record<string, unknown>> = [
        {
          Put: {
            TableName: tableName,
            Item: {
              PK: qPk(queueId),
              SK: 'META',
              itemType: 'QUEUE',
              ...nextQueue,
            },
            ConditionExpression: 'attribute_exists(PK) AND #v = :expectedVersion',
            ExpressionAttributeNames: { '#v': 'version' },
            ExpressionAttributeValues: { ':expectedVersion': expectedVersion },
          },
        },
      ];

      for (const t of updatedTokens) {
        transactItems.push({
          Put: {
            TableName: tableName,
            Item: {
              PK: qPk(queueId),
              SK: tokenSk(t.number),
              GSI1PK: `TOKEN#${t.tokenId}`,
              GSI1SK: 'META',
              itemType: 'TOKEN',
              ...t,
            },
          },
        });
      }

      if (events) {
        for (const ev of events) {
          transactItems.push({
            Put: {
              TableName: tableName,
              Item: {
                PK: qPk(queueId),
                SK: eventSk(ev.timestamp, ev.eventId),
                itemType: 'EVENT',
                ...ev,
              },
              ConditionExpression: 'attribute_not_exists(PK)',
            },
          });
        }
      }

      try {
        // DynamoDB TransactWrite supports up to 100 items; split safely if needed.
        if (transactItems.length <= 100) {
          await docClient.send(new commands.TransactWriteCommand({ TransactItems: transactItems }));
        } else {
          // Commit queue + first chunk atomically, remaining tokens/events right after.
          await docClient.send(
            new commands.TransactWriteCommand({ TransactItems: transactItems.slice(0, 100) })
          );
          for (let i = 100; i < transactItems.length; i += 100) {
            await docClient.send(
              new commands.TransactWriteCommand({
                TransactItems: transactItems.slice(i, i + 100),
              })
            );
          }
        }
      } catch (err) {
        if (isConditionalCheckError(err)) {
          throw new StoreError('VERSION_CONFLICT', 'Queue was updated elsewhere.');
        }
        throw err;
      }
    },

    async claimTokenAlert(queueId: string, tokenNumber: number, alertedAt: string) {
      const { docClient, commands } = await ensureClient();
      try {
        await docClient.send(
          new commands.UpdateCommand({
            TableName: tableName,
            Key: { PK: qPk(queueId), SK: tokenSk(tokenNumber) },
            UpdateExpression: 'SET alertedAt = :ts',
            ConditionExpression:
              'attribute_exists(PK) AND (attribute_not_exists(alertedAt) OR alertedAt = :null)',
            ExpressionAttributeValues: { ':ts': alertedAt, ':null': null },
          })
        );
        return true;
      } catch (err) {
        if (isConditionalCheckError(err)) return false;
        throw err;
      }
    },

    async claimTokenDepartureAlert(queueId: string, tokenNumber: number, alertedAt: string) {
      const { docClient, commands } = await ensureClient();
      try {
        await docClient.send(
          new commands.UpdateCommand({
            TableName: tableName,
            Key: { PK: qPk(queueId), SK: tokenSk(tokenNumber) },
            UpdateExpression: 'SET departureAlertedAt = :ts',
            ConditionExpression:
              'attribute_exists(PK) AND (attribute_not_exists(departureAlertedAt) OR departureAlertedAt = :null)',
            ExpressionAttributeValues: { ':ts': alertedAt, ':null': null },
          })
        );
        return true;
      } catch (err) {
        if (isConditionalCheckError(err)) return false;
        throw err;
      }
    },

    async recordTokenAlertDelivery(
      queueId: string,
      tokenNumber: number,
      delivery: AlertDeliveryStatus
    ) {
      const { docClient, commands } = await ensureClient();
      await docClient.send(
        new commands.UpdateCommand({
          TableName: tableName,
          Key: { PK: qPk(queueId), SK: tokenSk(tokenNumber) },
          UpdateExpression: 'SET alertDelivery = :d',
          ConditionExpression: 'attribute_exists(PK)',
          ExpressionAttributeValues: { ':d': delivery },
        })
      );
    },

    async updateTokenFields(queueId: string, tokenNumber: number, patch: TokenUpdatePatch) {
      const { docClient, commands } = await ensureClient();
      const sets: string[] = [];
      const values: Record<string, unknown> = {};
      if (patch.selectedSpotId !== undefined) {
        sets.push('selectedSpotId = :spotId');
        values[':spotId'] = patch.selectedSpotId;
      }
      if (patch.selectedWalkingMinutes !== undefined) {
        sets.push('selectedWalkingMinutes = :walkMin');
        values[':walkMin'] = patch.selectedWalkingMinutes;
      }
      if (patch.acknowledgedAt !== undefined) {
        sets.push('acknowledgedAt = :ackAt');
        values[':ackAt'] = patch.acknowledgedAt;
      }
      if (patch.arrivedAt !== undefined) {
        sets.push('arrivedAt = :arrAt');
        values[':arrAt'] = patch.arrivedAt;
      }
      if (patch.backupContacts !== undefined) {
        sets.push('backupContacts = :bc');
        values[':bc'] = patch.backupContacts;
      }
      if (sets.length === 0) return null;

      const res = await docClient.send(
        new commands.UpdateCommand({
          TableName: tableName,
          Key: { PK: qPk(queueId), SK: tokenSk(tokenNumber) },
          UpdateExpression: `SET ${sets.join(', ')}`,
          ConditionExpression: 'attribute_exists(PK)',
          ExpressionAttributeValues: values,
          ReturnValues: 'ALL_NEW',
        })
      );
      const attrs = res.Attributes as Record<string, unknown> | undefined;
      if (!attrs) return null;
      const t = stripKeys<Token>(attrs);
      return isItemExpired(t.ttl) ? null : t;
    },

    async markColdNight(queueId: string, coldLowC: number, nowIso: string) {
      const { docClient, commands } = await ensureClient();
      try {
        await docClient.send(
          new commands.UpdateCommand({
            TableName: tableName,
            Key: { PK: qPk(queueId), SK: 'META' },
            UpdateExpression:
              'SET coldNight = :true, coldLowC = :low, coldOperatorAlertedAt = :ts',
            ConditionExpression:
              'attribute_exists(PK) AND (attribute_not_exists(coldOperatorAlertedAt) OR coldOperatorAlertedAt = :null)',
            ExpressionAttributeValues: {
              ':true': true,
              ':low': coldLowC,
              ':ts': nowIso,
              ':null': null,
            },
          })
        );
        const q = await this.getQueue(queueId);
        return Boolean(q?.operatorPhone);
      } catch (err) {
        if (isConditionalCheckError(err)) {
          // Ensure coldNight/coldLowC stay updated even after first alert
          await docClient.send(
            new commands.UpdateCommand({
              TableName: tableName,
              Key: { PK: qPk(queueId), SK: 'META' },
              UpdateExpression: 'SET coldNight = :true, coldLowC = :low',
              ExpressionAttributeValues: { ':true': true, ':low': coldLowC },
            })
          );
          return false;
        }
        throw err;
      }
    },

    async upsertWaitSpot(spot: WaitSpot) {
      const { docClient, commands } = await ensureClient();
      await docClient.send(
        new commands.PutCommand({
          TableName: tableName,
          Item: {
            PK: qPk(spot.queueId),
            SK: spotSk(spot.spotId),
            itemType: 'WAITSPOT',
            ...spot,
          },
        })
      );
    },

    async getWaitSpot(queueId: string, spotId: string) {
      const { docClient, commands } = await ensureClient();
      const res = await docClient.send(
        new commands.GetCommand({
          TableName: tableName,
          Key: { PK: qPk(queueId), SK: spotSk(spotId) },
        })
      );
      const item = res.Item as Record<string, unknown> | undefined;
      if (!item) return null;
      const s = stripKeys<WaitSpot>(item);
      return isItemExpired(s.ttl) ? null : s;
    },

    async listWaitSpots(queueId: string) {
      const { docClient, commands } = await ensureClient();
      const res = await docClient.send(
        new commands.QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: { ':pk': qPk(queueId), ':prefix': 'WS#' },
        })
      );
      const items = (res.Items as Array<Record<string, unknown>> | undefined) ?? [];
      return items
        .map((i) => stripKeys<WaitSpot>(i))
        .filter((s) => !isItemExpired(s.ttl))
        .sort((a, b) => a.walkingMinutes - b.walkingMinutes);
    },

    async deleteWaitSpot(queueId: string, spotId: string) {
      const { docClient, commands } = await ensureClient();
      await docClient.send(
        new commands.DeleteCommand({
          TableName: tableName,
          Key: { PK: qPk(queueId), SK: spotSk(spotId) },
        })
      );
      return true;
    },

    async appendEvent(event: QueueEvent) {
      const { docClient, commands } = await ensureClient();
      try {
        await docClient.send(
          new commands.PutCommand({
            TableName: tableName,
            Item: {
              PK: qPk(event.queueId),
              SK: eventSk(event.timestamp, event.eventId),
              itemType: 'EVENT',
              ...event,
            },
            ConditionExpression: 'attribute_not_exists(PK)',
          })
        );
        return true;
      } catch (err) {
        if (isConditionalCheckError(err)) return false;
        throw err;
      }
    },

    async listQueueEvents(queueId: string, limit = 50) {
      const { docClient, commands } = await ensureClient();
      const res = await docClient.send(
        new commands.QueryCommand({
          TableName: tableName,
          KeyConditionExpression: 'PK = :pk AND begins_with(SK, :prefix)',
          ExpressionAttributeValues: { ':pk': qPk(queueId), ':prefix': 'EV#' },
          ScanIndexForward: false,
          Limit: limit,
        })
      );
      const items = (res.Items as Array<Record<string, unknown>> | undefined) ?? [];
      return items
        .map((i) => stripKeys<QueueEvent>(i))
        .filter((e) => !isItemExpired(e.ttl));
    },

    async listTokenEvents(queueId: string, tokenId: string, limit = 20) {
      const all = await this.listQueueEvents(queueId, 200);
      return all.filter((e) => e.tokenId === tokenId).slice(0, limit);
    },
  };
}
