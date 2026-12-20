/**
 * Baari Visit Journey / Hospital Visit Passport pure stage state machine.
 * Enforces conditional visit sequences, max transition bounds, and 48h retention.
 */
export type VisitStage =
  | 'REGISTRATION'
  | 'CONSULTATION'
  | 'LAB'
  | 'RESULTS'
  | 'PHARMACY'
  | 'COMPLETED';

export type VisitStageStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'SKIPPED';

export type VisitWorkflowStatus = 'RUNNING' | 'COMPLETED' | 'EXPIRED' | 'FAILED';

export interface VisitPassport {
  visitId: string;
  hospitalId: string;
  hospitalName: string;
  visitDate: string;
  visitType: 'NEW' | 'FOLLOW_UP';
  currentStage: VisitStage;
  applicableStages: VisitStage[];
  stageStatuses: Partial<Record<VisitStage, VisitStageStatus>>;
  transitionCount: number;
  workflowExecutionArn?: string | null;
  workflowStatus: VisitWorkflowStatus;
  /** Backend-only Step Functions callback token — NEVER returned to browsers! */
  pendingTaskToken?: string | null;
  operationalNotice?: string | null;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
  ttl: number;
}

export interface VisitEvent {
  eventId: string;
  visitId: string;
  eventType: 'VISIT_CREATED' | 'STAGE_COMPLETED' | 'STAGE_CORRECTED' | 'NOTICE_ADDED' | 'VISIT_CLOSED' | 'VISIT_EXPIRED';
  stage?: VisitStage | null;
  actorType: 'operator' | 'patient' | 'system';
  timestamp: string;
  note?: string | null;
  ttl: number;
}

export const MAX_PASSPORT_TRANSITIONS = 20;

export function buildApplicableStages(options: {
  needsLab?: boolean;
  needsResults?: boolean;
  needsPharmacy?: boolean;
}): VisitStage[] {
  const stages: VisitStage[] = ['REGISTRATION', 'CONSULTATION'];
  if (options.needsLab) stages.push('LAB');
  if (options.needsLab && options.needsResults) stages.push('RESULTS');
  if (options.needsPharmacy) stages.push('PHARMACY');
  stages.push('COMPLETED');
  return stages;
}

export function initStageStatuses(stages: readonly VisitStage[]): Partial<Record<VisitStage, VisitStageStatus>> {
  const map: Partial<Record<VisitStage, VisitStageStatus>> = {};
  stages.forEach((s, idx) => {
    map[s] = idx === 0 ? 'IN_PROGRESS' : 'PENDING';
  });
  return map;
}

/**
 * Pure transition: completes the current stage and advances to the next applicable stage.
 * Prevents duplicate completion and enforces MAX_PASSPORT_TRANSITIONS (<= 20).
 */
export function advanceVisitStage(
  visit: VisitPassport,
  stageToComplete: VisitStage,
  now: Date = new Date()
): { ok: true; next: VisitPassport } | { ok: false; error: string; message: string } {
  if (visit.workflowStatus !== 'RUNNING') {
    return {
      ok: false,
      error: 'VISIT_NOT_ACTIVE',
      message: `Visit is already ${visit.workflowStatus.toLowerCase()}.`,
    };
  }
  if (visit.transitionCount >= MAX_PASSPORT_TRANSITIONS) {
    return {
      ok: false,
      error: 'MAX_TRANSITIONS_REACHED',
      message: 'Maximum visit stage transitions reached.',
    };
  }
  if (visit.stageStatuses[stageToComplete] === 'COMPLETED') {
    return {
      ok: false,
      error: 'STAGE_ALREADY_COMPLETED',
      message: `${stageToComplete} is already completed.`,
    };
  }
  const idx = visit.applicableStages.indexOf(stageToComplete);
  if (idx === -1) {
    return {
      ok: false,
      error: 'INVALID_STAGE',
      message: `${stageToComplete} is not part of this visit.`,
    };
  }
  if (visit.currentStage !== stageToComplete) {
    return {
      ok: false,
      error: 'OUT_OF_ORDER',
      message: `Expected stage ${visit.currentStage} before completing ${stageToComplete}.`,
    };
  }

  const nextStatuses = { ...visit.stageStatuses };
  nextStatuses[stageToComplete] = 'COMPLETED';
  const nextStage = visit.applicableStages[idx + 1] ?? 'COMPLETED';
  const completedAll = nextStage === 'COMPLETED';
  if (completedAll) {
    nextStatuses.COMPLETED = 'COMPLETED';
  } else {
    nextStatuses[nextStage] = 'IN_PROGRESS';
  }

  return {
    ok: true,
    next: {
      ...visit,
      currentStage: nextStage,
      stageStatuses: nextStatuses,
      transitionCount: visit.transitionCount + 1,
      workflowStatus: completedAll ? 'COMPLETED' : 'RUNNING',
      pendingTaskToken: null,
      updatedAt: now.toISOString(),
    },
  };
}

/** Strips backend-only Step Functions callback task tokens before returning to any API caller. */
export function toPublicVisit(visit: VisitPassport): Omit<VisitPassport, 'pendingTaskToken'> {
  const { pendingTaskToken: _tok, ...pub } = visit;
  void _tok;
  return pub;
}
