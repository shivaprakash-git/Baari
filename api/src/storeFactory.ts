import { createInMemoryStore, type BaariStore } from './db.js';
import { createDynamoStore } from './dynamoDb.js';

export interface StoreFactoryConfig {
  adapter?: string;
  tableName?: string;
  region?: string;
}

/**
 * Selects the storage adapter from environment configuration:
 * - `STORAGE_ADAPTER=dynamo` -> production DynamoDB single-table store
 * - default / `memory`       -> local dev & unit-test in-memory store
 */
export function createStore(config: StoreFactoryConfig = {}): BaariStore {
  const adapter = (config.adapter ?? process.env.STORAGE_ADAPTER ?? 'memory').toLowerCase();
  if (adapter === 'dynamo' || adapter === 'dynamodb') {
    const tableName = config.tableName ?? process.env.TABLE_NAME ?? 'baari';
    return createDynamoStore({
      tableName,
      region: config.region ?? process.env.AWS_REGION ?? 'ap-south-1',
    });
  }
  return createInMemoryStore();
}
