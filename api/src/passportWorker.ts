import { logStructured } from './logger.js';
import type { VisitStage } from './logic/passport.js';
import type { Baari3Store } from './store3.js';
import { createBaari3Store, type AsyncBaari3Store } from './store3Dynamo.js';

export interface PassportWorkerEvent {
  action: 'VALIDATE' | 'AWAIT_STAGE' | 'COMPLETE' | 'EXPIRE_OR_FAIL';
  visitId: string;
  hospitalId: string;
  stage?: VisitStage;
  applicableStages?: VisitStage[];
  taskToken?: string;
  error?: unknown;
}

const defaultStore3 = createBaari3Store();

/**
 * AWS Step Functions Standard task worker for Baari Visit Journey / Hospital Visit Passport.
 * Keeps callback `taskToken` strictly backend-side and never logs or returns it.
 */
export async function runPassportTask(
  event: PassportWorkerEvent,
  store3: Baari3Store | AsyncBaari3Store = defaultStore3
): Promise<{ ok: boolean; action: string; visitId: string }> {
  const visit = await store3.getVisit(event.visitId);
  const nowIso = new Date().toISOString();

  if (event.action === 'VALIDATE') {
    logStructured({
      service: 'baari-passport-worker',
      environment: process.env.STAGE || 'dev',
      level: 'info',
      operation: 'validate_visit',
      outcome: 'ok',
      meta: { visitId: event.visitId, hospitalId: event.hospitalId },
    });
    return { ok: true, action: event.action, visitId: event.visitId };
  }

  if (event.action === 'AWAIT_STAGE' && visit && event.taskToken) {
    // Store callback token strictly inside backend state; never expose to browser
    await store3.updateVisit({
      ...visit,
      currentStage: event.stage ?? visit.currentStage,
      pendingTaskToken: event.taskToken,
      updatedAt: nowIso,
    });
    logStructured({
      service: 'baari-passport-worker',
      environment: process.env.STAGE || 'dev',
      level: 'info',
      operation: 'await_stage',
      outcome: 'ok',
      meta: { visitId: event.visitId, stage: event.stage ?? null },
    });
    return { ok: true, action: event.action, visitId: event.visitId };
  }

  if (event.action === 'COMPLETE' && visit) {
    await store3.updateVisit({
      ...visit,
      currentStage: 'COMPLETED',
      workflowStatus: 'COMPLETED',
      pendingTaskToken: null,
      stageStatuses: { ...visit.stageStatuses, COMPLETED: 'COMPLETED' },
      updatedAt: nowIso,
    });
    return { ok: true, action: event.action, visitId: event.visitId };
  }

  if (event.action === 'EXPIRE_OR_FAIL' && visit) {
    await store3.updateVisit({
      ...visit,
      workflowStatus: 'EXPIRED',
      pendingTaskToken: null,
      updatedAt: nowIso,
    });
    return { ok: true, action: event.action, visitId: event.visitId };
  }

  return { ok: true, action: event.action, visitId: event.visitId };
}

export async function handler(event: PassportWorkerEvent) {
  return runPassportTask(event, defaultStore3);
}
