/**
 * Baari Ready deterministic checklist builder.
 * Never uses generative AI to invent hospital requirements.
 */
export type ReadyPublicationStatus =
  | 'DRAFT'
  | 'VERIFIED'
  | 'PUBLISHED'
  | 'EXPIRED'
  | 'NEEDS_REVIEW';

export type VisitType = 'NEW' | 'FOLLOW_UP';

export interface ReadyDocumentMeta {
  docId: string;
  hospitalId: string;
  title: string;
  s3Key: string;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
  validUntil?: string | null;
}

export interface HospitalDepartment {
  departmentId: string;
  name: string;
  opdSchedule: string;
  newVisitChecklist: string[];
  followUpChecklist: string[];
  instructions?: string;
}

export interface HospitalProfile {
  hospitalId: string;
  name: string;
  city: string;
  address: string;
  contactPhone?: string;
  operatingHours: string;
  registrationInstructions: string;
  departments: HospitalDepartment[];
  notices: string[];
  documents: ReadyDocumentMeta[];
  sourceUrl?: string;
  sourceType: 'OFFICIAL' | 'DEMO_DATA';
  publicationStatus: ReadyPublicationStatus;
  verifiedBy?: string;
  verifiedAt?: string | null;
  validUntil?: string | null;
  version: number;
  updatedAt: string;
}

export interface ReadyChecklistResult {
  hospitalId: string;
  hospitalName: string;
  departmentId: string;
  departmentName: string;
  visitType: VisitType;
  visitDate: string;
  opdSchedule: string;
  registrationInstructions: string;
  items: string[];
  notices: string[];
  documents: ReadyDocumentMeta[];
  verificationStatus: ReadyPublicationStatus;
  isExpired: boolean;
  sourceType: 'OFFICIAL' | 'DEMO_DATA';
  verifiedAt: string | null;
}

/** Evaluates whether a hospital's verified info has passed its validUntil date. */
export function isReadyInfoExpired(
  profile: Pick<HospitalProfile, 'publicationStatus' | 'validUntil'>,
  now: Date = new Date()
): boolean {
  if (profile.publicationStatus === 'EXPIRED') return true;
  if (!profile.validUntil) return false;
  const expMs = Date.parse(profile.validUntil);
  if (!Number.isFinite(expMs)) return false;
  return now.getTime() > expMs;
}

/**
 * Deterministic generator: Hospital + Department + VisitType + Date -> Verified Readiness Checklist.
 */
export function buildReadyChecklist(input: {
  hospital: HospitalProfile;
  departmentId: string;
  visitType: VisitType;
  visitDate: string;
  now?: Date;
}): ReadyChecklistResult | null {
  const dept = input.hospital.departments.find((d) => d.departmentId === input.departmentId);
  if (!dept) return null;
  const expired = isReadyInfoExpired(input.hospital, input.now);
  const items =
    input.visitType === 'FOLLOW_UP'
      ? [...dept.followUpChecklist]
      : [...dept.newVisitChecklist];

  return {
    hospitalId: input.hospital.hospitalId,
    hospitalName: input.hospital.name,
    departmentId: dept.departmentId,
    departmentName: dept.name,
    visitType: input.visitType,
    visitDate: input.visitDate,
    opdSchedule: dept.opdSchedule,
    registrationInstructions: dept.instructions || input.hospital.registrationInstructions,
    items,
    notices: [...input.hospital.notices],
    documents: input.hospital.documents.map((d) => ({ ...d })),
    verificationStatus: expired ? 'EXPIRED' : input.hospital.publicationStatus,
    isExpired: expired,
    sourceType: input.hospital.sourceType,
    verifiedAt: input.hospital.verifiedAt ?? null,
  };
}
