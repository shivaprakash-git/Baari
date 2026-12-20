/**
 * Baari Offline Pocket Pass — explicit IndexedDB snapshot storage.
 * - Auto-expires after 48 hours.
 * - Never stores phone numbers, PINs, operator tokens, or medical records.
 * - Supports manual clear for shared devices.
 */
const DB_NAME = 'baari-pocket-pass-v1';
const STORE_NAME = 'snapshots';
const PASS_KEY = 'current';
const RETENTION_MS = 48 * 60 * 60 * 1000;

export interface PocketPassSnapshot {
  savedAt: string;
  expiresAt: string;
  hospitalName?: string;
  tokenNumber?: number;
  tokenId?: string;
  lastQueueStatus?: string;
  lastNowServing?: number;
  lastPeopleAhead?: number;
  readyChecklist?: {
    departmentName: string;
    visitType: string;
    items: string[];
    opdSchedule: string;
    instructions: string;
  };
  passport?: {
    visitId: string;
    currentStage: string;
    applicableStages: string[];
    workflowStatus: string;
  };
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE_NAME)) {
        req.result.createObjectStore(STORE_NAME);
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function savePocketPass(
  partial: Omit<PocketPassSnapshot, 'savedAt' | 'expiresAt'>
): Promise<PocketPassSnapshot> {
  const existing = await loadPocketPass();
  const now = new Date();
  const merged: PocketPassSnapshot = {
    ...(existing && (!partial.hospitalName || !existing.hospitalName || existing.hospitalName === partial.hospitalName) ? existing : {}),
    ...partial,
    savedAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + RETENTION_MS).toISOString(),
  };
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(merged, PASS_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
  return merged;
}

export async function loadPocketPass(): Promise<PocketPassSnapshot | null> {
  if (typeof indexedDB === 'undefined') return null;
  try {
    const db = await openDb();
    const record = await new Promise<PocketPassSnapshot | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(PASS_KEY);
      req.onsuccess = () => resolve(req.result as PocketPassSnapshot | undefined);
      req.onerror = () => reject(req.error);
    });
    db.close();
    if (!record) return null;
    if (Date.now() >= Date.parse(record.expiresAt)) {
      await clearPocketPass();
      return null;
    }
    return record;
  } catch {
    return null;
  }
}

export async function clearPocketPass(): Promise<void> {
  if (typeof indexedDB === 'undefined') return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(PASS_KEY);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    /* ignore */
  }
}
