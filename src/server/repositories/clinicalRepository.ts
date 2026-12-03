import type {
  AuditLogRecord,
  AudioAssetRecord,
  BillingSuggestionRecord,
  Clinic,
  ClinicalEvidenceSpanRecord,
  EncounterRecordV1,
  EncounterStatus,
  ModelRunRecord,
  PatientRecord,
  SafetyAlertRecord,
  SoapNoteVersionRecord,
  TranscriptRecord,
  UserRecord,
} from '../types';

export interface ClinicalRepository {
  // Auth tokens
  revokeToken(tokenId: string, expiresAtIso: string): Promise<void>;
  isTokenRevoked(tokenId: string): Promise<boolean>;

  // Clinics & Users
  findClinicById(clinicId: string): Promise<Clinic | null>;
  updateClinic(
    clinicId: string,
    patch: Partial<Pick<Clinic, 'name' | 'address' | 'prescriptionHeader'>>
  ): Promise<Clinic | null>;
  findUserByEmail(email: string): Promise<UserRecord | null>;
  findUserById(userId: string): Promise<UserRecord | null>;
  listUsersByClinic(clinicId: string): Promise<UserRecord[]>;
  createUser(user: UserRecord): Promise<UserRecord>;
  updateUser(
    userId: string,
    patch: Partial<Pick<UserRecord, 'role' | 'fullName' | 'credentials' | 'isActive'>>
  ): Promise<UserRecord | null>;

  // Patients
  listPatientsByClinic(clinicId: string, search?: string): Promise<PatientRecord[]>;
  findPatientById(patientId: string): Promise<PatientRecord | null>;
  createPatient(patient: PatientRecord): Promise<PatientRecord>;
  updatePatient(
    patientId: string,
    patch: Partial<
      Pick<
        PatientRecord,
        'fullName' | 'dobOrAge' | 'sex' | 'medicalHistory' | 'currentMedications' | 'knownAllergies'
      >
    >
  ): Promise<PatientRecord | null>;

  // Encounters & Pipeline Assets
  listEncountersByClinic(
    clinicId: string,
    filters?: { patientId?: string; status?: EncounterStatus }
  ): Promise<EncounterRecordV1[]>;
  findEncounterById(encounterId: string): Promise<EncounterRecordV1 | null>;
  createEncounter(encounter: EncounterRecordV1): Promise<EncounterRecordV1>;
  updateEncounter(
    encounterId: string,
    patch: Partial<Pick<EncounterRecordV1, 'status' | 'currentVersionId' | 'attendingDoctorId'>>
  ): Promise<EncounterRecordV1 | null>;

  createAudioAsset(asset: AudioAssetRecord): Promise<AudioAssetRecord>;
  findAudioAssetById(assetId: string): Promise<AudioAssetRecord | null>;
  listAudioAssetsByEncounter(encounterId: string): Promise<AudioAssetRecord[]>;

  createTranscript(transcript: TranscriptRecord): Promise<TranscriptRecord>;
  findTranscriptById(transcriptId: string): Promise<TranscriptRecord | null>;
  listTranscriptsByEncounter(encounterId: string): Promise<TranscriptRecord[]>;

  // Immutable Note Versioning
  listVersionsByEncounter(encounterId: string): Promise<SoapNoteVersionRecord[]>;
  findVersionById(versionId: string): Promise<SoapNoteVersionRecord | null>;
  createNoteVersion(version: SoapNoteVersionRecord): Promise<SoapNoteVersionRecord>;
  updateNoteVersion(
    versionId: string,
    patch: Partial<
      Pick<
        SoapNoteVersionRecord,
        | 'status'
        | 'soapPayload'
        | 'documentationConfidence'
        | 'contentSha256'
        | 'approvedBy'
        | 'approvedAt'
        | 'rejectedBy'
        | 'rejectedAt'
        | 'rejectionReason'
        | 'provenance'
      >
    >
  ): Promise<SoapNoteVersionRecord>;

  // Grounded Evidence, Safety Alerts, Billing, Model Runs, Audit Logs
  replaceEvidenceSpans(versionId: string, spans: ClinicalEvidenceSpanRecord[]): Promise<void>;
  listEvidenceSpans(versionId: string): Promise<ClinicalEvidenceSpanRecord[]>;

  replaceSafetyAlerts(versionId: string, alerts: SafetyAlertRecord[]): Promise<void>;
  listSafetyAlerts(versionId: string): Promise<SafetyAlertRecord[]>;

  replaceBillingSuggestions(versionId: string, items: BillingSuggestionRecord[]): Promise<void>;
  listBillingSuggestions(versionId: string): Promise<BillingSuggestionRecord[]>;

  createModelRun(run: ModelRunRecord): Promise<ModelRunRecord>;
  listModelRunsByEncounter(encounterId: string): Promise<ModelRunRecord[]>;

  appendAuditLog(entry: AuditLogRecord): Promise<AuditLogRecord>;
  listAuditLogsByClinic(clinicId: string, limit?: number): Promise<AuditLogRecord[]>;
}
