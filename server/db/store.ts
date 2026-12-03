import { PublicUserProfile, AuthUser, UserRole } from '../types/auth';
import {
  AudioAssetRecord,
  AuditLogRecord,
  BillingSuggestionRecord,
  ClinicRecord,
  EncounterRecord,
  EncounterStatus,
  EvidenceSpanRecord,
  ModelRunRecord,
  NoteApprovalRecord,
  PatientRecord,
  SafetyAlertRecord,
  SOAPNotePayload,
  SOAPNoteVersionRecord,
  TranscriptRecord,
} from '../types/clinical';

export interface CreatePatientInput {
  clinicId: string;
  userId?: string | null;
  mrn?: string | null;
  fullName: string;
  dobOrAge: string;
  sex?: string | null;
  medicalHistory?: string | null;
  currentMedications?: string | null;
  knownAllergies?: string | null;
}

export interface CreateUserInput {
  clinicId: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  fullName: string;
  credentials?: string | null;
}

export interface CreateTranscriptInput {
  encounterId: string;
  audioAssetId?: string | null;
  sourceType: 'manual' | 'asr';
  languageCode?: string | null;
  rawText: string;
  postprocessedText?: string | null;
}

export interface CreateDraftVersionInput {
  encounterId: string;
  transcriptId: string | null;
  soapPayload: SOAPNotePayload;
  contentSha256: string;
  createdBy: string | null;
  parentVersionId?: string | null;
  evidenceSpans: Array<Omit<EvidenceSpanRecord, 'id' | 'soapVersionId' | 'createdAt'>>;
  safetyAlerts: Array<Omit<SafetyAlertRecord, 'id' | 'soapVersionId' | 'createdAt'>>;
  billingSuggestions: Array<Omit<BillingSuggestionRecord, 'id' | 'soapVersionId' | 'createdAt'>>;
}

export interface ClinicalStore {
  readonly mode: 'postgres' | 'memory';
  ping(): Promise<boolean>;
  close(): Promise<void>;

  // Auth & Users
  findUserByEmail(email: string): Promise<AuthUser | null>;
  findUserById(id: string): Promise<AuthUser | null>;
  listClinicUsers(clinicId: string): Promise<PublicUserProfile[]>;
  createUser(input: CreateUserInput): Promise<PublicUserProfile>;
  updateUser(
    clinicId: string,
    userId: string,
    patch: { role?: UserRole; isActive?: boolean; credentials?: string | null }
  ): Promise<PublicUserProfile | null>;
  revokeToken(jti: string, expiresAtIso: string): Promise<void>;
  isTokenRevoked(jti: string): Promise<boolean>;

  // Clinics
  getClinic(clinicId: string): Promise<ClinicRecord | null>;
  updateClinic(
    clinicId: string,
    patch: { name?: string; address?: string | null; prescriptionHeader?: string | null }
  ): Promise<ClinicRecord | null>;

  // Patients
  listPatients(clinicId: string, query?: string): Promise<PatientRecord[]>;
  getPatient(patientId: string): Promise<PatientRecord | null>;
  createPatient(input: CreatePatientInput): Promise<PatientRecord>;
  updatePatient(patientId: string, patch: Partial<CreatePatientInput>): Promise<PatientRecord | null>;

  // Encounters & Audio & Transcripts
  listEncounters(
    clinicId: string,
    filters?: { status?: EncounterStatus; patientId?: string }
  ): Promise<EncounterRecord[]>;
  getEncounter(encounterId: string): Promise<EncounterRecord | null>;
  createEncounter(input: {
    clinicId: string;
    patientId: string;
    createdBy: string;
    attendingDoctorId?: string | null;
    encounterType: string;
  }): Promise<EncounterRecord>;
  updateEncounterStatus(
    encounterId: string,
    status: EncounterStatus,
    currentVersionId?: string | null
  ): Promise<EncounterRecord | null>;
  deleteEncounter(encounterId: string): Promise<boolean>;

  createAudioAsset(input: {
    encounterId: string;
    storageKey: string;
    mimeType: string;
    sizeBytes: number;
    durationSeconds?: number | null;
    sha256?: string | null;
  }): Promise<AudioAssetRecord>;
  getAudioAsset(audioAssetId: string): Promise<AudioAssetRecord | null>;

  createTranscript(input: CreateTranscriptInput): Promise<TranscriptRecord>;
  listTranscripts(encounterId: string): Promise<TranscriptRecord[]>;
  getTranscript(transcriptId: string): Promise<TranscriptRecord | null>;

  // Note Versions, Evidence, Safety, Billing
  createDraftVersion(input: CreateDraftVersionInput): Promise<{
    version: SOAPNoteVersionRecord;
    evidenceSpans: EvidenceSpanRecord[];
    safetyAlerts: SafetyAlertRecord[];
    billingSuggestions: BillingSuggestionRecord[];
  }>;
  updateDraftVersion(
    versionId: string,
    patch: {
      soapPayload: SOAPNotePayload;
      contentSha256: string;
      expectedContentSha256?: string;
      billingSuggestions?: Array<Omit<BillingSuggestionRecord, 'id' | 'soapVersionId' | 'createdAt'>>;
      acknowledgedAlertIds?: string[];
      acknowledgedBy?: string;
    }
  ): Promise<SOAPNoteVersionRecord>;
  submitForReview(input: {
    encounterId: string;
    versionId: string;
  }): Promise<SOAPNoteVersionRecord>;
  approveVersion(input: {
    encounterId: string;
    versionId: string;
    expectedContentSha256: string;
    approvedBy: string;
    attestationNote?: string | null;
  }): Promise<SOAPNoteVersionRecord>;
  rejectVersion(input: {
    encounterId: string;
    versionId: string;
    expectedContentSha256: string;
    rejectedBy: string;
    reason: string;
  }): Promise<SOAPNoteVersionRecord>;
  listNoteApprovals(encounterId: string): Promise<NoteApprovalRecord[]>;
  listNoteVersions(encounterId: string): Promise<SOAPNoteVersionRecord[]>;
  getNoteVersion(versionId: string): Promise<SOAPNoteVersionRecord | null>;
  getEvidenceSpans(versionId: string): Promise<EvidenceSpanRecord[]>;
  getSafetyAlerts(versionId: string): Promise<SafetyAlertRecord[]>;
  getBillingSuggestions(versionId: string): Promise<BillingSuggestionRecord[]>;

  // Model Runs & Audit Logs
  recordModelRun(input: Omit<ModelRunRecord, 'id' | 'createdAt'>): Promise<ModelRunRecord>;
  appendAuditLog(input: Omit<AuditLogRecord, 'id' | 'createdAt'>): Promise<AuditLogRecord>;
  listAuditLogs(clinicId: string, limit: number, offset: number): Promise<{ logs: AuditLogRecord[]; total: number }>;
}
