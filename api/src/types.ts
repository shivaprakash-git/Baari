/**
 * Shared domain types for Baari — aligned field-for-field with docs/PRD.md.
 * Imported by both `api` and `web` (via `@shared/types`).
 * MUST stay pure (zero Node.js imports) so Vite bundles cleanly for browsers.
 */

export type Lang = 'en' | 'hi';

export type QueueStatus = 'open' | 'serving' | 'paused' | 'closed';

/** Stored PRD token statuses. */
export type TokenStatus = 'waiting' | 'called' | 'served' | 'missed';

/** Alert delivery status visible ONLY to the authenticated operator. */
export type AlertDeliveryStatus = 'sent' | 'failed' | 'no_phone' | 'pending';

/**
 * UI display state derived from TokenStatus + QueueStatus + peopleAhead.
 * Maps to the 7 token view states in docs/PRD.md.
 */
export type DisplayTokenState =
  | 'waiting'
  | 'get_ready'
  | 'your_turn'
  | 'served'
  | 'missed'
  | 'paused'
  | 'closed';

export interface WarmPlace {
  name: string;
  walkingMinutes: number;
  note?: string;
}

/* ── SafeWait Network ──────────────────────────────────────────── */

export type WaitSpotStatus = 'OPEN' | 'FULL' | 'CLOSED' | 'UNKNOWN';
export type WaitSpotVerificationSource = 'FACILITY_VERIFIED' | 'OPERATOR_REPORTED' | 'DEMO_DATA';
export type WaitSpotType = 'WAITING_HALL' | 'NIGHT_SHELTER' | 'COVERED_AREA' | 'OTHER';

export interface WaitSpot {
  spotId: string;
  queueId: string;
  name: string;
  type: WaitSpotType;
  walkingMinutes: number;
  amenities: string[];
  capacity?: number | null;
  availableSlots?: number | null;
  status: WaitSpotStatus;
  lastVerifiedAt: string;
  verificationSource: WaitSpotVerificationSource;
  notes?: string;
  ttl: number;
}

export interface PublicWaitSpot extends WaitSpot {
  /** True when lastVerifiedAt is older than WAITSPOT_STALE_MINUTES. */
  isStale: boolean;
  /** Safe status shown to families (always UNKNOWN when stale). */
  effectiveStatus: WaitSpotStatus;
}

/* ── WalkBack Intelligence ─────────────────────────────────────── */

export type WalkBackConfidence = 'HIGH' | 'MEDIUM' | 'LOW' | 'UNAVAILABLE';
export type WalkBackUnavailableReason = 'paused' | 'stale' | 'closed' | 'insufficient_data' | null;

export interface WalkBackRecommendation {
  serviceWindowStart: string | null;
  serviceWindowEnd: string | null;
  serviceWindowLabel: string | null;
  recommendedDepartureAt: string | null;
  recommendedDepartureLabel: string | null;
  walkingMinutes: number;
  safetyBufferMinutes: number;
  confidence: WalkBackConfidence;
  unavailableReason: WalkBackUnavailableReason;
  sampleSize: number;
  updatedAt: string;
}

/* ── Queue Continuity ──────────────────────────────────────────── */

export type PauseReason = 'STAFF_BREAK' | 'COUNTER_DELAY' | 'SYSTEM_ISSUE' | 'WEATHER' | 'OTHER';

/* ── Family Safety Net ─────────────────────────────────────────── */

export interface BackupContact {
  contactId: string;
  label?: string;
  /** Private: NEVER included in public API responses or logs. */
  phone: string;
  lang: Lang;
  consentedAt: string;
  consentPurpose: string;
  revokedAt?: string | null;
}

export interface PublicBackupContact {
  contactId: string;
  label?: string;
  /** Only last 4 digits shown to token holder for management. */
  last4: string;
  lang: Lang;
  consentedAt: string;
  revokedAt?: string | null;
}

/* ── Append-Only Event History ─────────────────────────────────── */

export type QueueEventType =
  | 'QUEUE_CREATED'
  | 'TOKEN_ISSUED'
  | 'TOKEN_CALLED'
  | 'CALL_ACKNOWLEDGED'
  | 'ARRIVAL_CONFIRMED'
  | 'TOKEN_SERVED'
  | 'TOKEN_MISSED'
  | 'TOKEN_RECALLED'
  | 'QUEUE_PAUSED'
  | 'QUEUE_RESUMED'
  | 'QUEUE_CLOSED'
  | 'WAITSPOT_STATUS_CHANGED'
  | 'WAITSPOT_SELECTED'
  | 'DEPARTURE_ALERT_SENT'
  | 'BACKUP_CONTACT_ADDED'
  | 'BACKUP_CONTACT_REVOKED';

export interface QueueEvent {
  eventId: string;
  queueId: string;
  tokenId?: string | null;
  eventType: QueueEventType;
  actorType: 'operator' | 'patient' | 'system';
  actorId?: string | null;
  timestamp: string;
  previousState?: string | null;
  newState?: string | null;
  metadata?: Record<string, string | number | boolean | null>;
  idempotencyKey?: string | null;
  ttl: number;
}

export interface Queue {
  queueId: string;
  name: string;
  /** Next occurrence of the chosen start time in Asia/Kolkata as ISO 8601. */
  serviceStart: string;
  status: QueueStatus;
  joinKey: string;
  /** Private: NEVER included in public API responses. */
  pinHash: string;
  nextNumber: number;
  nowServing: number;
  /** Incremented on every operator mutation for optimistic concurrency control. */
  version: number;
  /** Private: NEVER included in public API responses. */
  operatorPhone?: string;
  lat?: number;
  lon?: number;
  coldNight: boolean;
  coldLowC: number | null;
  places: WarmPlace[];
  /** FairCall grace window in minutes for a called token. */
  graceMinutes?: number;
  /** Queue Continuity pause metadata. */
  pauseReason?: PauseReason | null;
  pauseMessage?: string | null;
  expectedResumeAt?: string | null;
  pauseNotes?: string | null;
  pausedAt?: string | null;
  resumedAt?: string | null;
  /** Last queue version for which pause/resume notifications were dispatched. */
  continuityNotifiedVersion?: number;
  createdAt: string;
  ttl: number;
}

export interface Token {
  tokenId: string;
  queueId: string;
  number: number;
  status: TokenStatus;
  recalled: boolean;
  /** Number of times this token was recalled (bounded FairCall tracking). */
  recallCount?: number;
  recalledAt?: string | null;
  name?: string;
  /** Private: NEVER included in public API responses. Normalized as +91<10 digits>. */
  phone?: string;
  lang: Lang;
  issuedBy: 'self' | 'operator';
  joinedAt: string;
  calledAt: string | null;
  servedAt: string | null;
  alertedAt: string | null;
  /** Operator-only SMS delivery outcome (never exposed on public token view). */
  alertDelivery?: AlertDeliveryStatus;
  /** SafeWait selected waiting location & walking time. */
  selectedSpotId?: string | null;
  selectedWalkingMinutes?: number | null;
  /** WalkBack once-only departure alert timestamp. */
  departureAlertedAt?: string | null;
  /** FairCall acknowledgement & arrival timestamps. */
  acknowledgedAt?: string | null;
  arrivedAt?: string | null;
  graceExpiresAt?: string | null;
  /** Family Safety Net opted-in backup contacts (PRIVATE phones!). */
  backupContacts?: BackupContact[];
  ttl: number;
}

export type PublicToken = Omit<Token, 'phone' | 'alertDelivery' | 'backupContacts'>;

export interface PublicQueue {
  queueId: string;
  name: string;
  status: QueueStatus;
  nowServing: number;
  waitingCount: number;
  serviceStart: string;
  coldNight: boolean;
  coldLowC: number | null;
  places: WarmPlace[];
  graceMinutes?: number;
  pauseReason?: PauseReason | null;
  pauseMessage?: string | null;
  expectedResumeAt?: string | null;
  pauseNotes?: string | null;
  pausedAt?: string | null;
  resumedAt?: string | null;
}

export interface OperatorTokenRow {
  tokenId: string;
  number: number;
  name?: string;
  phone?: string;
  status: TokenStatus;
  recalled: boolean;
  issuedBy: 'self' | 'operator';
  lang: Lang;
  joinedAt: string;
  calledAt: string | null;
  servedAt: string | null;
  alertedAt: string | null;
  alertDelivery: AlertDeliveryStatus;
  acknowledgedAt?: string | null;
  arrivedAt?: string | null;
  graceExpiresAt?: string | null;
  selectedSpotId?: string | null;
  selectedWalkingMinutes?: number | null;
  departureAlertedAt?: string | null;
  backupContactCount?: number;
}

export interface OperatorTokensResponse {
  queueId: string;
  placeName: string;
  tokens: OperatorTokenRow[];
}

export interface OperatorQueue extends PublicQueue {
  version: number;
  joinKey: string;
  nextNumber: number;
  servedCount: number;
  missedNumbers: number[];
  waitingTokens: Array<{
    number: number;
    name?: string;
    recalled: boolean;
    issuedBy: 'self' | 'operator';
  }>;
  operatorPhone?: string;
  lat?: number;
  lon?: number;
  updatedAt: string;
}

export type EstimateUnavailableReason = 'paused' | 'stale' | null;

export interface EstimateResult {
  secondsPerToken: number;
  estimatedAt: string | null;
  beBackBy: string | null;
  /** Formatted clock string like "about 7:40 am" (null when unavailable). */
  estimatedLabel: string | null;
  /** Formatted clock string like "7:25 am" (null when unavailable). */
  beBackByLabel: string | null;
  unavailableReason: EstimateUnavailableReason;
}

export interface TokenView {
  tokenId: string;
  number: number;
  status: TokenStatus;
  displayState: DisplayTokenState;
  recalled: boolean;
  name?: string;
  /** Safe boolean indicating whether a phone number was saved for SMS (never exposes phone). */
  hasPhone: boolean;
  nowServing: number;
  peopleAhead: number;
  estimatedAt: string | null;
  beBackBy: string | null;
  estimatedLabel: string | null;
  beBackByLabel: string | null;
  estimateUnavailableReason: EstimateUnavailableReason;
  secondsPerToken: number;
  alertedAt: string | null;
  departureAlertedAt?: string | null;
  selectedSpotId?: string | null;
  selectedWalkingMinutes?: number | null;
  walkBack?: WalkBackRecommendation;
  availableWaitSpots?: PublicWaitSpot[];
  acknowledgedAt?: string | null;
  arrivedAt?: string | null;
  graceExpiresAt?: string | null;
  backupContacts?: PublicBackupContact[];
  recentEvents?: Array<Pick<QueueEvent, 'eventId' | 'eventType' | 'timestamp' | 'newState'>>;
  progress: number;
  queue: PublicQueue;
  updatedAt: string;
}

export interface ShiftHandoverSummary {
  queueId: string;
  status: QueueStatus;
  nowServing: number;
  waitingCount: number;
  missedCount: number;
  servedCount: number;
  pauseReason: PauseReason | null;
  expectedResumeAt: string | null;
  recentEvents: QueueEvent[];
  generatedAt: string;
}

export interface UpsertWaitSpotInput {
  spotId?: string;
  name: string;
  type: WaitSpotType;
  walkingMinutes: number;
  amenities: string[];
  capacity?: number | null;
  availableSlots?: number | null;
  status: WaitSpotStatus;
  verificationSource: WaitSpotVerificationSource;
  notes?: string;
}

export interface UpdateWaitSpotInput {
  name?: string;
  type?: WaitSpotType;
  walkingMinutes?: number;
  amenities?: string[];
  capacity?: number | null;
  availableSlots?: number | null;
  status?: WaitSpotStatus;
  verificationSource?: WaitSpotVerificationSource;
  notes?: string;
}

export interface AddBackupContactInput {
  label?: string;
  phone: string;
  lang?: Lang;
  consent: boolean;
}

export interface CreateQueueInput {
  name: string;
  serviceStart: string;
  pin: string;
  operatorPhone?: string;
  lat?: number;
  lon?: number;
  places?: WarmPlace[];
}

export interface CreateQueueResponse {
  queueId: string;
  joinKey: string;
  operatorToken: string;
  queue: PublicQueue;
}

export interface LoginResponse {
  operatorToken: string;
  joinKey: string;
}

export interface JoinQueueInput {
  joinKey: string;
  name?: string;
  phone?: string;
  lang?: Lang;
  existingTokenId?: string | null;
}

export interface JoinQueueResponse {
  tokenId: string;
  number: number;
  alreadyJoined: boolean;
}

export interface IssueTokenInput {
  name?: string;
  phone?: string;
  lang?: Lang;
}

export interface IssueTokenResponse {
  tokenId: string;
  number: number;
}

export interface CallNextResponse {
  queueEmpty: boolean;
  nowServing: number;
  calledToken: PublicToken | null;
  alertedTokenIds: string[];
  version: number;
}

export interface RecallResponse {
  recalledToken: PublicToken;
  version: number;
}

export interface ColdCheckResponse {
  coldNight: boolean;
  coldLowC: number | null;
  banner: string | null;
  notifiedOperator: boolean;
}

export interface ApiErrorBody {
  error: string;
  message: string;
}
