import type {
  AddBackupContactInput,
  CallNextResponse,
  ColdCheckResponse,
  CreateQueueInput,
  CreateQueueResponse,
  IssueTokenInput,
  IssueTokenResponse,
  JoinQueueInput,
  JoinQueueResponse,
  LoginResponse,
  OperatorQueue,
  OperatorTokensResponse,
  PauseReason,
  PublicBackupContact,
  PublicQueue,
  PublicWaitSpot,
  QueueEvent,
  QueueStatus,
  RecallResponse,
  ShiftHandoverSummary,
  TokenView,
  UpdateWaitSpotInput,
  UpsertWaitSpotInput,
} from '@shared/types';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

/**
 * Baari API contract (docs/PRD.md + operator-only GET /queues/{id}/tokens).
 * Defaults to `real` so shared/multi-device flows always work across phones.
 * Opt into browser-only mock mode explicitly with `VITE_API_MODE=mock`.
 */
export interface BaariApiClient {
  readonly mode: 'mock' | 'real';
  createQueue(input: CreateQueueInput): Promise<CreateQueueResponse>;
  login(queueId: string, pin: string): Promise<LoginResponse>;
  getQueue(queueId: string): Promise<PublicQueue>;
  getOperatorQueue(queueId: string, operatorToken: string): Promise<OperatorQueue>;
  getOperatorTokens(queueId: string, operatorToken: string): Promise<OperatorTokensResponse>;
  joinQueue(queueId: string, input: JoinQueueInput): Promise<JoinQueueResponse>;
  issueToken(
    queueId: string,
    operatorToken: string,
    input: IssueTokenInput
  ): Promise<IssueTokenResponse>;
  getToken(tokenId: string): Promise<TokenView>;
  callNext(queueId: string, operatorToken: string, version: number): Promise<CallNextResponse>;
  markMissed(queueId: string, operatorToken: string, version: number): Promise<CallNextResponse>;
  recall(
    queueId: string,
    operatorToken: string,
    number: number,
    version: number
  ): Promise<RecallResponse>;
  setStatus(
    queueId: string,
    operatorToken: string,
    status: Exclude<QueueStatus, 'open'>,
    version: number,
    options?: {
      pauseReason?: PauseReason;
      pauseMessage?: string;
      expectedResumeAt?: string;
      pauseNotes?: string;
    }
  ): Promise<PublicQueue>;
  coldCheck(queueId: string, operatorToken: string): Promise<ColdCheckResponse>;
  /* ── Baari 2.0 ── */
  getWaitSpots(queueId: string): Promise<PublicWaitSpot[]>;
  upsertWaitSpot(
    queueId: string,
    operatorToken: string,
    input: UpsertWaitSpotInput
  ): Promise<PublicWaitSpot>;
  updateWaitSpot(
    queueId: string,
    operatorToken: string,
    spotId: string,
    input: UpdateWaitSpotInput
  ): Promise<PublicWaitSpot>;
  deleteWaitSpot(queueId: string, operatorToken: string, spotId: string): Promise<void>;
  selectWaitSpot(
    tokenId: string,
    spotId: string,
    walkingMinutes?: number
  ): Promise<{ selectedSpotId: string | null; selectedWalkingMinutes: number }>;
  acknowledgeCall(tokenId: string): Promise<{ acknowledgedAt: string; alreadyAcknowledged: boolean }>;
  confirmArrival(tokenId: string): Promise<{ arrivedAt: string; alreadyArrived: boolean }>;
  addBackupContact(
    tokenId: string,
    input: AddBackupContactInput
  ): Promise<{ backupContacts: PublicBackupContact[]; contactId?: string }>;
  revokeBackupContact(
    tokenId: string,
    contactId: string
  ): Promise<{ backupContacts: PublicBackupContact[] }>;
  getQueueEvents(queueId: string, operatorToken: string): Promise<QueueEvent[]>;
  getHandoverSummary(queueId: string, operatorToken: string): Promise<ShiftHandoverSummary>;
}

const API_MODE = (import.meta.env.VITE_API_MODE as string | undefined) === 'mock' ? 'mock' : 'real';

let cachedClient: BaariApiClient | null = null;

export async function getApiClient(): Promise<BaariApiClient> {
  if (cachedClient) return cachedClient;
  if (API_MODE === 'mock') {
    const mod = await import('./mockClient');
    cachedClient = mod.createMockClient();
  } else {
    const mod = await import('./realClient');
    cachedClient = mod.createRealClient();
  }
  return cachedClient;
}

export function isMockMode(): boolean {
  return API_MODE === 'mock';
}
