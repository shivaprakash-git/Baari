import { randomUUID } from 'node:crypto';
import { createDynamoBaari3Store } from '../api/dist/store3Dynamo.js';

const [hospitalId, category, sourceType] = process.argv.slice(2);
const categories = new Set([
  'REGISTRATION_OPEN', 'REGISTRATION_DELAYED', 'REGISTRATION_CLOSED',
  'QUEUE_MOVING', 'QUEUE_SLOW', 'QUEUE_STOPPED', 'WAITING_AREA_AVAILABLE',
  'WAITING_AREA_FULL', 'DEPARTMENT_UNAVAILABLE', 'OTHER',
]);
if (!process.env.TABLE_NAME || !hospitalId || !categories.has(category) ||
    !['OFFICIAL', 'VOLUNTEER_VERIFIED'].includes(sourceType)) {
  throw new Error('Usage: set TABLE_NAME and run node scripts/publish-pulse.mjs <hospitalId> <category> <OFFICIAL|VOLUNTEER_VERIFIED>');
}
const store = createDynamoBaari3Store({
  tableName: process.env.TABLE_NAME,
  region: process.env.AWS_REGION || 'ap-south-1',
});
if (!await store.getHospital(hospitalId)) throw new Error('Hospital not found.');
const now = new Date();
const id = randomUUID();
await store.submitObservation({
  reportId: id, hospitalId, category, sourceType,
  createdAt: now.toISOString(), expiresAt: new Date(now.getTime() + 900000).toISOString(),
  idempotencyKey: id, ttl: Math.floor(now.getTime() / 1000) + 48 * 3600,
});
console.log('Pulse update published.');
