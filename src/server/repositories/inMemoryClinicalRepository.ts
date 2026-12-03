import { hashPassword } from '../middleware/auth';
import { ImmutableNoteVersionError } from '../middleware/errorHandler';
import type {
  AuditLogRecord,
  AudioAssetRecord,
  BillingSuggestionRecord,
  Clinic,
  ClinicalEvidenceSpanRecord,
  EncounterRecordV1,
  EncounterStatus,
  ModelRunRecord,
  Organization,
  PatientRecord,
  SafetyAlertRecord,
  SoapNoteVersionRecord,
  TranscriptRecord,
  UserRecord,
} from '../types';
import type { ClinicalRepository } from './clinicalRepository';

export class InMemoryClinicalRepository implements ClinicalRepository {
  private readonly organizations = new Map<string, Organization>();
  private readonly clinics = new Map<string, Clinic>();
  private readonly users = new Map<string, UserRecord>();
  private readonly revokedTokens = new Map<string, string>();
  private readonly patients = new Map<string, PatientRecord>();
  private readonly encounters = new Map<string, EncounterRecordV1>();
  private readonly audioAssets = new Map<string, AudioAssetRecord>();
  private readonly transcripts = new Map<string, TranscriptRecord>();
  private readonly versions = new Map<string, SoapNoteVersionRecord>();
  private readonly evidenceSpans = new Map<string, ClinicalEvidenceSpanRecord[]>();
  private readonly safetyAlerts = new Map<string, SafetyAlertRecord[]>();
  private readonly billingSuggestions = new Map<string, BillingSuggestionRecord[]>();
  private readonly modelRuns = new Map<string, ModelRunRecord[]>();
  private readonly auditLogs: AuditLogRecord[] = [];

  constructor(options: { seedDemo?: boolean } = { seedDemo: true }) {
    if (options.seedDemo !== false) {
      this.seedInitialData();
    }
  }

  private seedInitialData(): void {
    const now = new Date().toISOString();
    this.organizations.set('org_default', {
      id: 'org_default',
      name: 'MedScribe Health Network',
      planTier: 'clinical',
      status: 'active',
      createdAt: now,
      updatedAt: now,
    });
    this.clinics.set('clinic_alpha', {
      id: 'clinic_alpha',
      organizationId: 'org_default',
      name: 'Primary Care Outreach Clinic A',
      address: '101 Health Way',
      prescriptionHeader: { clinicName: 'Primary Care Outreach Clinic A', licenseRef: 'DEMO-CLINIC-A' },
      status: 'active',
      createdAt: now,
      updatedAt: now,
    });
    this.clinics.set('clinic_beta', {
      id: 'clinic_beta',
      organizationId: 'org_default',
      name: 'Community Clinic Beta',
      address: '202 Care Ave',
      prescriptionHeader: { clinicName: 'Community Clinic Beta', licenseRef: 'DEMO-CLINIC-B' },
      status: 'active',
      createdAt: now,
      updatedAt: now,
    });

    const seedUsers: Array<Omit<UserRecord, 'passwordHash' | 'createdAt' | 'updatedAt'> & { rawPw: string }> = [
      { id: 'usr_super', clinicId: 'clinic_alpha', email: 'superadmin@medscribe.local', rawPw: 'SuperAdmin123!', role: 'super_admin', fullName: 'Platform Super Admin', credentials: null, isActive: true },
      { id: 'usr_cadmin_a', clinicId: 'clinic_alpha', email: 'admin@medscribe.local', rawPw: 'ClinicAdmin123!', role: 'clinic_admin', fullName: 'Clinic Alpha Admin', credentials: null, isActive: true },
      { id: 'usr_doc_a', clinicId: 'clinic_alpha', email: 'doctor@medscribe.local', rawPw: 'DoctorPass123!', role: 'doctor', fullName: 'Dr. Asha Mehta', credentials: 'MBBS, MD', isActive: true },
      { id: 'usr_rec_a', clinicId: 'clinic_alpha', email: 'receptionist@medscribe.local', rawPw: 'Reception123!', role: 'receptionist', fullName: 'Priya Nair', credentials: null, isActive: true },
      { id: 'usr_pat_a', clinicId: 'clinic_alpha', email: 'patient@medscribe.local', rawPw: 'PatientPass123!', role: 'patient', fullName: 'Demo Patient', credentials: null, isActive: true },
      { id: 'usr_doc_b', clinicId: 'clinic_beta', email: 'doctor.beta@medscribe.local', rawPw: 'DoctorBeta123!', role: 'doctor', fullName: 'Dr. Vikram Rao', credentials: 'MBBS', isActive: true },
    ];

    for (const u of seedUsers) {
      this.users.set(u.id, {
        id: u.id,
        clinicId: u.clinicId,
        email: u.email,
        passwordHash: hashPassword(u.rawPw),
        role: u.role,
        fullName: u.fullName,
        credentials: u.credentials,
        isActive: u.isActive,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  async revokeToken(tokenId: string, expiresAtIso: string): Promise<void> {
    this.revokedTokens.set(tokenId, expiresAtIso);
  }

  async isTokenRevoked(tokenId: string): Promise<boolean> {
    return this.revokedTokens.has(tokenId);
  }

  async findClinicById(clinicId: string): Promise<Clinic | null> {
    const c = this.clinics.get(clinicId);
    return c ? { ...c, prescriptionHeader: { ...c.prescriptionHeader } } : null;
  }

  async updateClinic(
    clinicId: string,
    patch: Partial<Pick<Clinic, 'name' | 'address' | 'prescriptionHeader'>>
  ): Promise<Clinic | null> {
    const cur = this.clinics.get(clinicId);
    if (!cur) return null;
    const updated: Clinic = {
      ...cur,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    this.clinics.set(clinicId, updated);
    return { ...updated };
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const norm = email.trim().toLowerCase();
    for (const u of this.users.values()) {
      if (u.email.toLowerCase() === norm) return { ...u };
    }
    return null;
  }

  async findUserById(userId: string): Promise<UserRecord | null> {
    const u = this.users.get(userId);
    return u ? { ...u } : null;
  }

  async listUsersByClinic(clinicId: string): Promise<UserRecord[]> {
    return Array.from(this.users.values())
      .filter((u) => u.clinicId === clinicId)
      .map((u) => ({ ...u }));
  }

  async createUser(user: UserRecord): Promise<UserRecord> {
    this.users.set(user.id, { ...user });
    return { ...user };
  }

  async updateUser(
    userId: string,
    patch: Partial<Pick<UserRecord, 'role' | 'fullName' | 'credentials' | 'isActive'>>
  ): Promise<UserRecord | null> {
    const cur = this.users.get(userId);
    if (!cur) return null;
    const updated: UserRecord = { ...cur, ...patch, updatedAt: new Date().toISOString() };
    this.users.set(userId, updated);
    return { ...updated };
  }

  async listPatientsByClinic(clinicId: string, search?: string): Promise<PatientRecord[]> {
    const q = (search || '').trim().toLowerCase();
    return Array.from(this.patients.values())
      .filter((p) => p.clinicId === clinicId)
      .filter((p) => !q || p.fullName.toLowerCase().includes(q) || (p.mrn || '').toLowerCase().includes(q))
      .map((p) => ({ ...p }));
  }

  async findPatientById(patientId: string): Promise<PatientRecord | null> {
    const p = this.patients.get(patientId);
    return p ? { ...p } : null;
  }

  async createPatient(patient: PatientRecord): Promise<PatientRecord> {
    this.patients.set(patient.id, { ...patient });
    return { ...patient };
  }

  async updatePatient(
    patientId: string,
    patch: Partial<
      Pick<
        PatientRecord,
        'fullName' | 'dobOrAge' | 'sex' | 'medicalHistory' | 'currentMedications' | 'knownAllergies'
      >
    >
  ): Promise<PatientRecord | null> {
    const cur = this.patients.get(patientId);
    if (!cur) return null;
    const updated: PatientRecord = { ...cur, ...patch, updatedAt: new Date().toISOString() };
    this.patients.set(patientId, updated);
    return { ...updated };
  }

  async listEncountersByClinic(
    clinicId: string,
    filters?: { patientId?: string; status?: EncounterStatus }
  ): Promise<EncounterRecordV1[]> {
    return Array.from(this.encounters.values())
      .filter((e) => e.clinicId === clinicId)
      .filter((e) => !filters?.patientId || e.patientId === filters.patientId)
      .filter((e) => !filters?.status || e.status === filters.status)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((e) => ({ ...e }));
  }

  async findEncounterById(encounterId: string): Promise<EncounterRecordV1 | null> {
    const e = this.encounters.get(encounterId);
    return e ? { ...e } : null;
  }

  async createEncounter(encounter: EncounterRecordV1): Promise<EncounterRecordV1> {
    this.encounters.set(encounter.id, { ...encounter });
    return { ...encounter };
  }

  async updateEncounter(
    encounterId: string,
    patch: Partial<Pick<EncounterRecordV1, 'status' | 'currentVersionId' | 'attendingDoctorId'>>
  ): Promise<EncounterRecordV1 | null> {
    const cur = this.encounters.get(encounterId);
    if (!cur) return null;
    const updated: EncounterRecordV1 = { ...cur, ...patch, updatedAt: new Date().toISOString() };
    this.encounters.set(encounterId, updated);
    return { ...updated };
  }

  async createAudioAsset(asset: AudioAssetRecord): Promise<AudioAssetRecord> {
    this.audioAssets.set(asset.id, { ...asset });
    return { ...asset };
  }

  async findAudioAssetById(assetId: string): Promise<AudioAssetRecord | null> {
    const a = this.audioAssets.get(assetId);
    return a ? { ...a } : null;
  }

  async listAudioAssetsByEncounter(encounterId: string): Promise<AudioAssetRecord[]> {
    return Array.from(this.audioAssets.values())
      .filter((a) => a.encounterId === encounterId)
      .map((a) => ({ ...a }));
  }

  async createTranscript(transcript: TranscriptRecord): Promise<TranscriptRecord> {
    this.transcripts.set(transcript.id, { ...transcript });
    return { ...transcript };
  }

  async findTranscriptById(transcriptId: string): Promise<TranscriptRecord | null> {
    const t = this.transcripts.get(transcriptId);
    return t ? { ...t } : null;
  }

  async listTranscriptsByEncounter(encounterId: string): Promise<TranscriptRecord[]> {
    return Array.from(this.transcripts.values())
      .filter((t) => t.encounterId === encounterId)
      .sort((a, b) => a.versionNumber - b.versionNumber)
      .map((t) => ({ ...t }));
  }

  async listVersionsByEncounter(encounterId: string): Promise<SoapNoteVersionRecord[]> {
    return Array.from(this.versions.values())
      .filter((v) => v.encounterId === encounterId)
      .sort((a, b) => a.versionNumber - b.versionNumber)
      .map((v) => structuredClone(v));
  }

  async findVersionById(versionId: string): Promise<SoapNoteVersionRecord | null> {
    const v = this.versions.get(versionId);
    return v ? structuredClone(v) : null;
  }

  async createNoteVersion(version: SoapNoteVersionRecord): Promise<SoapNoteVersionRecord> {
    const cloned = structuredClone(version);
    this.versions.set(version.id, cloned);
    return structuredClone(cloned);
  }

  async updateNoteVersion(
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
  ): Promise<SoapNoteVersionRecord> {
    const cur = this.versions.get(versionId);
    if (!cur) {
      throw new Error(`Note version not found: ${versionId}`);
    }
    if (cur.status === 'approved') {
      throw new ImmutableNoteVersionError();
    }
    const updated = structuredClone({ ...cur, ...patch });
    this.versions.set(versionId, updated);
    return structuredClone(updated);
  }

  async replaceEvidenceSpans(versionId: string, spans: ClinicalEvidenceSpanRecord[]): Promise<void> {
    this.evidenceSpans.set(versionId, spans.map((s) => ({ ...s })));
  }

  async listEvidenceSpans(versionId: string): Promise<ClinicalEvidenceSpanRecord[]> {
    return (this.evidenceSpans.get(versionId) || []).map((s) => ({ ...s }));
  }

  async replaceSafetyAlerts(versionId: string, alerts: SafetyAlertRecord[]): Promise<void> {
    this.safetyAlerts.set(versionId, alerts.map((a) => ({ ...a })));
  }

  async listSafetyAlerts(versionId: string): Promise<SafetyAlertRecord[]> {
    return (this.safetyAlerts.get(versionId) || []).map((a) => ({ ...a }));
  }

  async replaceBillingSuggestions(versionId: string, items: BillingSuggestionRecord[]): Promise<void> {
    this.billingSuggestions.set(versionId, items.map((i) => ({ ...i })));
  }

  async listBillingSuggestions(versionId: string): Promise<BillingSuggestionRecord[]> {
    return (this.billingSuggestions.get(versionId) || []).map((i) => ({ ...i }));
  }

  async createModelRun(run: ModelRunRecord): Promise<ModelRunRecord> {
    const list = this.modelRuns.get(run.encounterId) || [];
    list.push({ ...run });
    this.modelRuns.set(run.encounterId, list);
    return { ...run };
  }

  async listModelRunsByEncounter(encounterId: string): Promise<ModelRunRecord[]> {
    return (this.modelRuns.get(encounterId) || []).map((r) => ({ ...r }));
  }

  async appendAuditLog(entry: AuditLogRecord): Promise<AuditLogRecord> {
    const copy = { ...entry, metadata: { ...entry.metadata } };
    this.auditLogs.push(copy);
    return { ...copy };
  }

  async listAuditLogsByClinic(clinicId: string, limit = 100): Promise<AuditLogRecord[]> {
    return this.auditLogs
      .filter((a) => a.clinicId === clinicId)
      .slice(-limit)
      .reverse()
      .map((a) => ({ ...a, metadata: { ...a.metadata } }));
  }
}
