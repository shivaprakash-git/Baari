import { CONFIG } from '../config.js';

const QUEUE_ID_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const URL_SAFE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

function randomFromAlphabet(alphabet: string, length: number, randomBytesFn?: (n: number) => Uint8Array): string {
  const bytes = randomBytesFn
    ? randomBytesFn(length)
    : (() => {
        const arr = new Uint8Array(length);
        if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
          globalThis.crypto.getRandomValues(arr);
        } else {
          for (let i = 0; i < length; i += 1) arr[i] = Math.floor(Math.random() * 256);
        }
        return arr;
      })();

  let out = '';
  for (let i = 0; i < length; i += 1) {
    const b = bytes[i] ?? 0;
    out += alphabet[b % alphabet.length];
  }
  return out;
}

/** 6 chars from A-Z and 2-9 (excluding confusing 0/O/1/I). */
export function generateQueueId(randomBytesFn?: (n: number) => Uint8Array): string {
  return randomFromAlphabet(QUEUE_ID_ALPHABET, 6, randomBytesFn);
}

/** 10 URL-safe random characters. */
export function generateTokenId(randomBytesFn?: (n: number) => Uint8Array): string {
  return randomFromAlphabet(URL_SAFE_ALPHABET, 10, randomBytesFn);
}

/** 8 URL-safe random characters. */
export function generateJoinKey(randomBytesFn?: (n: number) => Uint8Array): string {
  return randomFromAlphabet(URL_SAFE_ALPHABET, 8, randomBytesFn);
}

/** Accept 10-digit Indian numbers (optional +91 / 0 prefix) and store as +91<10 digits>. */
export function normalizeIndianPhone(input: string): string | null {
  const digits = input.replace(/\D/g, '');
  if (digits.length === 10 && /^[6-9]/.test(digits)) {
    return `+91${digits}`;
  }
  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]/.test(digits[2] ?? '')) {
    return `+${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('0') && /^[6-9]/.test(digits[1] ?? '')) {
    return `+91${digits.slice(1)}`;
  }
  return null;
}

/**
 * Given a time-of-day string "HH:MM" (IST / Asia/Kolkata, UTC+05:30),
 * return the next occurrence as an ISO 8601 string relative to `now`.
 */
export function nextServiceStartIso(timeOfDay: string, now: Date = new Date()): string {
  const match = /^(\d{1,2}):(\d{2})$/.exec(timeOfDay.trim());
  if (!match) return timeOfDay;
  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return timeOfDay;

  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const nowIstMs = now.getTime() + IST_OFFSET_MS;
  const nowIst = new Date(nowIstMs);

  const candidateIstMs = Date.UTC(
    nowIst.getUTCFullYear(),
    nowIst.getUTCMonth(),
    nowIst.getUTCDate(),
    hh,
    mm,
    0,
    0
  );
  const adjustedIstMs =
    candidateIstMs <= nowIstMs ? candidateIstMs + 24 * 60 * 60 * 1000 : candidateIstMs;

  return new Date(adjustedIstMs - IST_OFFSET_MS).toISOString();
}

export function ttlFromNow(now: Date = new Date()): number {
  return Math.floor(now.getTime() / 1000) + CONFIG.TTL_HOURS * 3600;
}
