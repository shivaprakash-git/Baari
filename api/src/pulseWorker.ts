import { logStructured } from './logger.js';
import type { PulseObservation } from './logic/pulse.js';
import { getQuotaLimitsFromEnv, type Baari3Store } from './store3.js';
import { createBaari3Store, type AsyncBaari3Store } from './store3Dynamo.js';

export interface SqsRecordLike {
  messageId: string;
  body: string;
}

export interface SqsBatchEvent {
  Records: SqsRecordLike[];
}

export interface SqsBatchResponse {
  batchItemFailures: Array<{ itemIdentifier: string }>;
}

const defaultStore3 = createBaari3Store();

/**
 * Processes a batch of Pulse observations from SQS with partial batch failure support.
 * Enforces idempotency and server-side monthly SQS processing quota.
 */
export async function processPulseBatch(
  event: SqsBatchEvent,
  store3: Baari3Store | AsyncBaari3Store = defaultStore3
): Promise<SqsBatchResponse> {
  const limits = getQuotaLimitsFromEnv();
  const failures: Array<{ itemIdentifier: string }> = [];

  for (const record of event.Records) {
    try {
      if (!await store3.consumeMonthlyQuota('sqs_jobs', limits.sqsJobsPerMonth)) {
        logStructured({
          service: 'baari-pulse-worker',
          environment: process.env.STAGE || 'dev',
          level: 'warn',
          operation: 'process_pulse_record',
          outcome: 'rejected',
          meta: { reason: 'SQS_MONTHLY_QUOTA_REACHED' },
        });
        continue;
      }

      const obs = JSON.parse(record.body) as PulseObservation;
      if (!obs.hospitalId || !obs.category || !obs.idempotencyKey) {
        failures.push({ itemIdentifier: record.messageId });
        continue;
      }
      const res = await store3.submitObservation(obs);
      logStructured({
        service: 'baari-pulse-worker',
        environment: process.env.STAGE || 'dev',
        level: 'info',
        operation: 'process_pulse_record',
        outcome: 'ok',
        meta: { hospitalId: obs.hospitalId, duplicate: res.duplicate },
      });
    } catch {
      failures.push({ itemIdentifier: record.messageId });
      logStructured({
        service: 'baari-pulse-worker',
        environment: process.env.STAGE || 'dev',
        level: 'error',
        operation: 'process_pulse_record',
        outcome: 'error',
        meta: { messageId: record.messageId },
      });
    }
  }

  return { batchItemFailures: failures };
}

export async function handler(event: SqsBatchEvent): Promise<SqsBatchResponse> {
  return processPulseBatch(event, defaultStore3);
}
