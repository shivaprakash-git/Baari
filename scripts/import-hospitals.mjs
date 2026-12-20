import { readFile } from 'node:fs/promises';
import { createDynamoBaari3Store } from '../api/dist/store3Dynamo.js';

const file = process.argv[2];
if (!file || !process.env.TABLE_NAME) {
  throw new Error('Usage: set TABLE_NAME and run node scripts/import-hospitals.mjs <profiles.json>');
}
const profiles = JSON.parse(await readFile(file, 'utf8'));
if (!Array.isArray(profiles) || !profiles.length) throw new Error('Expected a nonempty array of hospital profiles.');
for (const h of profiles) {
  if (!h || !/^[A-Za-z0-9_-]{2,40}$/.test(h.hospitalId) ||
      !['name', 'city', 'address', 'operatingHours', 'registrationInstructions', 'updatedAt'].every(k => typeof h[k] === 'string' && h[k].trim()) ||
      !['OFFICIAL', 'DEMO_DATA'].includes(h.sourceType) ||
      !['DRAFT', 'VERIFIED', 'PUBLISHED', 'EXPIRED', 'NEEDS_REVIEW'].includes(h.publicationStatus) ||
      !Array.isArray(h.departments) || !h.departments.length ||
      !h.departments.every(d => d && typeof d.departmentId === 'string' && typeof d.name === 'string' &&
        typeof d.opdSchedule === 'string' && Array.isArray(d.newVisitChecklist) &&
        d.newVisitChecklist.every(x => typeof x === 'string') && Array.isArray(d.followUpChecklist) &&
        d.followUpChecklist.every(x => typeof x === 'string')) ||
      !Array.isArray(h.notices) || !Array.isArray(h.documents) || !Number.isInteger(h.version)) {
    throw new Error('Invalid hospital profile. Check the profile schema before importing.');
  }
}
const store = createDynamoBaari3Store({
  tableName: process.env.TABLE_NAME,
  region: process.env.AWS_REGION || 'ap-south-1',
});
for (const hospital of profiles) await store.upsertHospital(hospital);
console.log(`Imported ${profiles.length} hospital profile(s).`);
