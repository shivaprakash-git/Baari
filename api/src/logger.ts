/**
 * AWS Lambda Powertools-compatible structured logger (zero extra bundle weight).
 * Enforces consistent fields and strips sensitive keys (phone, pin, secret, taskToken, ip).
 */
const REDACTED_KEYS = new Set([
  'phone',
  'operatorPhone',
  'pin',
  'pinHash',
  'joinKey',
  'secret',
  'signingSecret',
  'token',
  'taskToken',
  'callbackToken',
  'authorization',
  'ip',
  'sourceIp',
]);

function sanitizeMeta(meta: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta)) {
    if (REDACTED_KEYS.has(k) || REDACTED_KEYS.has(k.toLowerCase())) {
      out[k] = '[REDACTED]';
    } else {
      out[k] = v;
    }
  }
  return out;
}

export interface LogEntry {
  service: string;
  environment: string;
  level: 'info' | 'warn' | 'error';
  operation: string;
  outcome: 'ok' | 'rejected' | 'error';
  correlationId?: string;
  durationMs?: number;
  meta?: Record<string, unknown>;
}

export function logStructured(entry: LogEntry): void {
  const payload = {
    ts: new Date().toISOString(),
    service: entry.service,
    environment: entry.environment,
    level: entry.level,
    operation: entry.operation,
    outcome: entry.outcome,
    ...(entry.correlationId ? { correlationId: entry.correlationId } : {}),
    ...(entry.durationMs !== undefined ? { durationMs: entry.durationMs } : {}),
    ...(entry.meta ? sanitizeMeta(entry.meta) : {}),
  };
  console.log(JSON.stringify(payload));
}
