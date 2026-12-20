import { createHmac, randomBytes, scryptSync, timingSafeEqual } from 'node:crypto';
import { SESSION_TTL_HOURS } from './config.js';

export function hashPin(pin: string): string {
  const salt = randomBytes(16).toString('hex');
  const derived = scryptSync(pin, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPin(pin: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, hex] = parts;
  if (!salt || !hex) return false;
  const expected = Buffer.from(hex, 'hex');
  const actual = scryptSync(pin, salt, expected.length);
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

export interface BearerPayload {
  queueId: string;
  exp: number;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function base64UrlDecode(input: string): string {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(`${padded}${'='.repeat(padLen)}`, 'base64').toString('utf8');
}

function signSegment(segment: string, secret: string): string {
  return base64UrlEncode(createHmac('sha256', secret).update(segment).digest());
}

export function issueOperatorToken(
  queueId: string,
  secret: string,
  nowMs: number = Date.now()
): string {
  const payload: BearerPayload = {
    queueId,
    exp: Math.floor(nowMs / 1000) + SESSION_TTL_HOURS * 3600,
  };
  const body = base64UrlEncode(JSON.stringify(payload));
  const sig = signSegment(body, secret);
  return `${body}.${sig}`;
}

export function verifyOperatorToken(
  token: string,
  secret: string,
  expectedQueueId?: string,
  nowMs: number = Date.now()
): BearerPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, sig] = parts;
  if (!body || !sig) return null;

  const expectedSig = signSegment(body, secret);
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(base64UrlDecode(body)) as Partial<BearerPayload>;
    if (typeof parsed.queueId !== 'string' || typeof parsed.exp !== 'number') return null;
    if (parsed.exp <= Math.floor(nowMs / 1000)) return null;
    if (expectedQueueId && parsed.queueId !== expectedQueueId) return null;
    return { queueId: parsed.queueId, exp: parsed.exp };
  } catch {
    return null;
  }
}

export function constantTimeStringEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

export interface RateLimiter {
  allow(key: string, maxRequests: number, windowMs: number, nowMs?: number): boolean;
  reset(): void;
}

export function createInMemoryRateLimiter(): RateLimiter {
  const buckets = new Map<string, number[]>();

  return {
    allow(key, maxRequests, windowMs, nowMs = Date.now()) {
      const cutoff = nowMs - windowMs;
      const existing = (buckets.get(key) ?? []).filter((ts) => ts > cutoff);
      if (existing.length >= maxRequests) {
        buckets.set(key, existing);
        return false;
      }
      existing.push(nowMs);
      buckets.set(key, existing);
      return true;
    },
    reset() {
      buckets.clear();
    },
  };
}

/**
 * Resolves the HMAC signing secret from environment variables.
 * In production (STAGE === 'prod'), fails closed if missing or shorter than 16 chars.
 */
export function resolveSigningSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = env.SIGNING_SECRET?.trim() ?? '';
  if (secret.length >= 16) return secret;
  if (env.STAGE === 'prod') {
    throw new Error('SIGNING_SECRET must be set and at least 16 characters in production.');
  }
  return secret || 'local-dev-signing-secret-change-in-prod';
}
