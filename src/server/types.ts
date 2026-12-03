import type {
  DocumentationConfidence,
  PatientInfo,
  SOAPNote,
  SafetyAlert,
} from '../types';

export type UserRole =
  | 'super_admin'
  | 'clinic_admin'
  | 'doctor'
  | 'receptionist'
  | 'patient';

export type EncounterStatus = 'intake' | 'draft' | 'in_review' | 'approved';

export type NoteVersionStatus =
  | 'ai_draft'
  | 'draft'
  | 'in_review'
  | 'approved'
  | 'rejected'
  | 'superseded';

export type VerificationStatus = 'supported' | 'uncertain' | 'unsupported';
export type EpistemicStatus = 'present' | 'absent' | 'uncertain';
export type Temporality = 'current' | 'past' | 'planned' | 'unknown';

export interface Organization {
  id: string;
  name: string;
  planTier: string;
  status: 'active' | 'suspended';
  createdAt: string;
  updatedAt: string;
}

export interface Clinic {
  id: string;
  organizationId: string;
  name: string;
  address: string | null;
  prescriptionHeader: Record<string, unknown>;
  status: 'active' | 'suspended';
  createdAt: string;
  updatedAt: string;
}

export interface UserRecord {
  id: string;
  clinicId: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  fullName: string;
  credentials: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PublicUser {
  id: string;
  clinicId: string;
  email: string;
  role: UserRole;
  fullName: string;
  credentials: string | null;
  isActive: boolean;
  createdAt: string;
}

export interface PatientRecord {
  id: string;
  clinicId: string;
  userId: string | null;
  mrn: string | null;
  fullName: string;
  dobOrAge: string;
  sex: string | null;
  medicalHistory: string | null;
  currentMedications: string | null;
  knownAllergies: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface EncounterRecordV1 {
  id: string;
  clinicId: string;
  patientId: string;
  createdBy: string;
  attendingDoctorId: string | null;
  encounterType: string;
  status: EncounterStatus;
  currentVersionId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AudioAssetRecord {
  id: string;
  encounterId: string;
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  durationSeconds: number | null;
  sha256: string | null;
  createdAt: string;
}

export interface TranscriptRecord {
  id: string;
  encounterId: string;
  audioAssetId: string | null;
  versionNumber: number;
  sourceType: 'manual' | 'asr';
  languageCode: string;
  rawText: string;
  normalizedText: string;
  createdAt: string;
}

export interface SoapNoteVersionRecord {
  id: string;
  encounterId: string;
  transcriptId: string | null;
  versionNumber: number;
  status: NoteVersionStatus;
  soapPayload: SOAPNote;
  documentationConfidence: DocumentationConfidence | null;
  contentSha256: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  rejectedBy: string | null;
  rejectedAt: string | null;
  rejectionReason: string | null;
  parentVersionId: string | null;
  provenance: 'ai_extracted' | 'clinician_edited';
  createdBy: string;
  createdAt: string;
}

export interface ClinicalEvidenceSpanRecord {
  id: string;
  soapVersionId: string;
  transcriptId: string;
  section: 'S' | 'O' | 'A' | 'P';
  claimPath: string;
  claimText: string;
  sourceQuote: string | null;
  startOffset: number | null;
  endOffset: number | null;
  verificationStatus: VerificationStatus;
  epistemicStatus: EpistemicStatus;
  temporality: Temporality;
  provenance: 'ai_extracted' | 'clinician_entered';
  createdAt: string;
}

export interface SafetyAlertRecord {
  id: string;
  soapVersionId: string;
  alertType: SafetyAlert['type'];
  severity: SafetyAlert['severity'];
  message: string;
  acknowledged: boolean;
  acknowledgedBy: string | null;
  acknowledgedAt: string | null;
  createdAt: string;
}

export interface BillingSuggestionRecord {
  id: string;
  soapVersionId: string;
  codeType: 'ICD-10' | 'CPT';
  code: string;
  description: string;
  confidence: string | null;
  rationale: string | null;
  isConfirmedByDoctor: boolean;
  label: string;
  createdAt: string;
}

export interface ModelRunRecord {
  id: string;
  encounterId: string;
  stage: 'asr' | 'clinical_ie' | 'soap_generation' | 'faithfulness_verification';
  adapterName: string;
  modelId: string;
  checkpointVersion: string | null;
  promptVersion: string;
  latencyMs: number;
  status: 'succeeded' | 'failed';
  createdAt: string;
}

export interface AuditLogRecord {
  id: string;
  clinicId: string;
  actorUserId: string;
  actorRole: UserRole;
  action: string;
  resourceType: string;
  resourceId: string;
  metadata: Record<string, unknown>;
  ipHash: string | null;
  requestId: string | null;
  createdAt: string;
}

export interface AuthTokenPayload {
  sub: string;
  clinicId: string;
  role: UserRole;
  jti: string;
  iat: number;
  exp: number;
}

export interface AuthenticatedContext {
  user: PublicUser;
  tokenId: string;
  expiresAt: string;
}

export function patientRecordToPatientInfo(
  patient: PatientRecord,
  clinicLocation?: string,
  encounterType?: string
): PatientInfo {
  return {
    id: patient.id,
    name: patient.fullName,
    age: patient.dobOrAge,
    sex: patient.sex || undefined,
    gender: patient.sex || undefined,
    medicalHistory: patient.medicalHistory || undefined,
    currentMedications: patient.currentMedications || undefined,
    knownAllergies: patient.knownAllergies || undefined,
    encounterType: encounterType || 'Primary Care Consultation',
    clinicLocation: clinicLocation || undefined,
  };
}

export function toPublicUser(user: UserRecord): PublicUser {
  return {
    id: user.id,
    clinicId: user.clinicId,
    email: user.email,
    role: user.role,
    fullName: user.fullName,
    credentials: user.credentials,
    isActive: user.isActive,
    createdAt: user.createdAt,
  };
}
