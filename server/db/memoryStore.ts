import { randomUUID } from 'node:crypto';
import { AuthUser, PublicUserProfile, UserRole } from '../types/auth';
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
import { ClinicalStore, CreateDraftVersionInput, CreatePatientInput, CreateTranscriptInput, CreateUserInput } from './store';

export class ConflictError extends Error {
  readonly code: string;
  constructor(message: string, code = 'CONFLICT') {
    super(message);
    this.code = code;
  }
}

export class MemoryClinicalStore implements ClinicalStore {
  readonly mode = 'memory' as const;

  private clinics = new Map<string, ClinicRecord>();
  private users = new Map<string, AuthUser>();
  private revokedTokens = new Map<string, number>();
  private patients = new Map<string, PatientRecord>();
  private encounters = new Map<string, EncounterRecord>();
  private audioAssets = new Map<string, AudioAssetRecord>();
  private transcripts = new Map<string, TranscriptRecord>();
  private versions = new Map<string, SOAPNoteVersionRecord>();
  private evidenceSpans = new Map<string, EvidenceSpanRecord[]>();
  private safetyAlerts = new Map<string, SafetyAlertRecord[]>();
  private billingSuggestions = new Map<string, BillingSuggestionRecord[]>();
  private modelRuns: ModelRunRecord[] = [];
  private auditLogs: AuditLogRecord[] = [];
  private noteApprovals: NoteApprovalRecord[] = [];

  constructor(seedDefaultClinic = true) {
    if (seedDefaultClinic) {
      const now = new Date().toISOString();
      const orgId = '00000000-0000-4000-8000-000000000001';
      const clinicId = '00000000-0000-4000-8000-000000000010';
      this.clinics.set(clinicId, {
        id: clinicId,
        organizationId: orgId,
        name: 'MedScribe Primary Care Clinic',
        address: '100 Health Way',
        prescriptionHeader: 'MedScribe Primary Care Clinic — Licensed Clinical Documentation',
        isActive: true,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  seedUser(user: AuthUser): void {
    this.users.set(user.id, { ...user });
  }

  seedClinic(clinic: ClinicRecord): void {
    this.clinics.set(clinic.id, { ...clinic });
  }

  async ping(): Promise<boolean> {
    return true;
  }

  async close(): Promise<void> {
    // No-op for memory store
  }

  async findUserByEmail(email: string): Promise<AuthUser | null> {
    const normalized = email.trim().toLowerCase();
    for (const user of this.users.values()) {
      if (user.email.toLowerCase() === normalized) {
        return { ...user };
      }
    }
    return null;
  }

  async findUserById(id: string): Promise<AuthUser | null> {
    const u = this.users.get(id);
    return u ? { ...u } : null;
  }

  private toPublicUser(u: AuthUser): PublicUserProfile {
    return {
      id: u.id,
      clinicId: u.clinicId,
      email: u.email,
      role: u.role,
      fullName: u.fullName,
      credentials: u.credentials,
      isActive: u.isActive,
    };
  }

  async listClinicUsers(clinicId: string): Promise<PublicUserProfile[]> {
    return Array.from(this.users.values())
      .filter((u) => u.clinicId === clinicId)
      .map((u) => this.toPublicUser(u));
  }

  async createUser(input: CreateUserInput): Promise<PublicUserProfile> {
    const existing = await this.findUserByEmail(input.email);
    if (existing) {
      throw new ConflictError('User with this email already exists', 'EMAIL_EXISTS');
    }
    const now = new Date().toISOString();
    const user: AuthUser = {
      id: randomUUID(),
      clinicId: input.clinicId,
      email: input.email.trim().toLowerCase(),
      passwordHash: input.passwordHash,
      role: input.role,
      fullName: input.fullName,
      credentials: input.credentials ?? null,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };
    this.users.set(user.id, user);
    return this.toPublicUser(user);
  }

  async updateUser(
    clinicId: string,
    userId: string,
    patch: { role?: UserRole; isActive?: boolean; credentials?: string | null }
  ): Promise<PublicUserProfile | null> {
    const u = this.users.get(userId);
    if (!u || u.clinicId !== clinicId) return null;
    const updated: AuthUser = {
      ...u,
      role: patch.role ?? u.role,
      isActive: patch.isActive ?? u.isActive,
      credentials: patch.credentials !== undefined ? patch.credentials : u.credentials,
      updatedAt: new Date().toISOString(),
    };
    this.users.set(userId, updated);
    return this.toPublicUser(updated);
  }

  async revokeToken(jti: string, expiresAtIso: string): Promise<void> {
    this.revokedTokens.set(jti, Date.parse(expiresAtIso));
  }

  async isTokenRevoked(jti: string): Promise<boolean> {
    return this.revokedTokens.has(jti);
  }

  async getClinic(clinicId: string): Promise<ClinicRecord | null> {
    const c = this.clinics.get(clinicId);
    return c ? { ...c } : null;
  }

  async updateClinic(
    clinicId: string,
    patch: { name?: string; address?: string | null; prescriptionHeader?: string | null }
  ): Promise<ClinicRecord | null> {
    const c = this.clinics.get(clinicId);
    if (!c) return null;
    const updated: ClinicRecord = {
      ...c,
      name: patch.name ?? c.name,
      address: patch.address !== undefined ? patch.address : c.address,
      prescriptionHeader:
        patch.prescriptionHeader !== undefined ? patch.prescriptionHeader : c.prescriptionHeader,
      updatedAt: new Date().toISOString(),
    };
    this.clinics.set(clinicId, updated);
    return { ...updated };
  }

  async listPatients(clinicId: string, query?: string): Promise<PatientRecord[]> {
    const q = query?.trim().toLowerCase();
    return Array.from(this.patients.values())
      .filter((p) => {
        if (p.clinicId !== clinicId) return false;
        if (!q) return true;
        return (
          p.fullName.toLowerCase().includes(q) ||
          (p.mrn && p.mrn.toLowerCase().includes(q))
        );
      })
      .map((p) => ({ ...p }));
  }

  async getPatient(patientId: string): Promise<PatientRecord | null> {
    const p = this.patients.get(patientId);
    return p ? { ...p } : null;
  }

  async createPatient(input: CreatePatientInput): Promise<PatientRecord> {
    const now = new Date().toISOString();
    const patient: PatientRecord = {
      id: randomUUID(),
      clinicId: input.clinicId,
      userId: input.userId ?? null,
      mrn: input.mrn ?? null,
      fullName: input.fullName,
      dobOrAge: input.dobOrAge,
      sex: input.sex ?? null,
      medicalHistory: input.medicalHistory ?? null,
      currentMedications: input.currentMedications ?? null,
      knownAllergies: input.knownAllergies ?? null,
      createdAt: now,
      updatedAt: now,
    };
    this.patients.set(patient.id, patient);
    return { ...patient };
  }

  async updatePatient(
    patientId: string,
    patch: Partial<CreatePatientInput>
  ): Promise<PatientRecord | null> {
    const existing = this.patients.get(patientId);
    if (!existing) return null;
    const updated: PatientRecord = {
      ...existing,
      userId: patch.userId !== undefined ? patch.userId : existing.userId,
      mrn: patch.mrn !== undefined ? patch.mrn : existing.mrn,
      fullName: patch.fullName ?? existing.fullName,
      dobOrAge: patch.dobOrAge ?? existing.dobOrAge,
      sex: patch.sex !== undefined ? patch.sex : existing.sex,
      medicalHistory:
        patch.medicalHistory !== undefined ? patch.medicalHistory : existing.medicalHistory,
      currentMedications:
        patch.currentMedications !== undefined
          ? patch.currentMedications
          : existing.currentMedications,
      knownAllergies:
        patch.knownAllergies !== undefined ? patch.knownAllergies : existing.knownAllergies,
      updatedAt: new Date().toISOString(),
    };
    this.patients.set(patientId, updated);
    return { ...updated };
  }

  async listEncounters(
    clinicId: string,
    filters?: { status?: EncounterStatus; patientId?: string }
  ): Promise<EncounterRecord[]> {
    return Array.from(this.encounters.values())
      .filter((e) => {
        if (e.clinicId !== clinicId) return false;
        if (filters?.status && e.status !== filters.status) return false;
        if (filters?.patientId && e.patientId !== filters.patientId) return false;
        return true;
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((e) => ({ ...e }));
  }

  async getEncounter(encounterId: string): Promise<EncounterRecord | null> {
    const e = this.encounters.get(encounterId);
    return e ? { ...e } : null;
  }

  async createEncounter(input: {
    clinicId: string;
    patientId: string;
    createdBy: string;
    attendingDoctorId?: string | null;
    encounterType: string;
  }): Promise<EncounterRecord> {
    const now = new Date().toISOString();
    const encounter: EncounterRecord = {
      id: randomUUID(),
      clinicId: input.clinicId,
      patientId: input.patientId,
      createdBy: input.createdBy,
      attendingDoctorId: input.attendingDoctorId ?? null,
      encounterType: input.encounterType,
      status: 'intake',
      currentVersionId: null,
      createdAt: now,
      updatedAt: now,
    };
    this.encounters.set(encounter.id, encounter);
    return { ...encounter };
  }

  async updateEncounterStatus(
    encounterId: string,
    status: EncounterStatus,
    currentVersionId?: string | null
  ): Promise<EncounterRecord | null> {
    const e = this.encounters.get(encounterId);
    if (!e) return null;
    const updated: EncounterRecord = {
      ...e,
      status,
      currentVersionId:
        currentVersionId !== undefined ? currentVersionId : e.currentVersionId,
      updatedAt: new Date().toISOString(),
    };
    this.encounters.set(encounterId, updated);
    return { ...updated };
  }

  async deleteEncounter(encounterId: string): Promise<boolean> {
    if (!this.encounters.has(encounterId)) return false;
    this.encounters.delete(encounterId);
    for (const [id, asset] of this.audioAssets.entries()) {
      if (asset.encounterId === encounterId) this.audioAssets.delete(id);
    }
    for (const [id, tr] of this.transcripts.entries()) {
      if (tr.encounterId === encounterId) this.transcripts.delete(id);
    }
    for (const [id, ver] of this.versions.entries()) {
      if (ver.encounterId === encounterId) {
        this.versions.delete(id);
        this.evidenceSpans.delete(id);
        this.safetyAlerts.delete(id);
        this.billingSuggestions.delete(id);
      }
    }
    this.noteApprovals = this.noteApprovals.filter((a) => a.encounterId !== encounterId);
    return true;
  }

  async createAudioAsset(input: {
    encounterId: string;
    storageKey: string;
    mimeType: string;
    sizeBytes: number;
    durationSeconds?: number | null;
    sha256?: string | null;
  }): Promise<AudioAssetRecord> {
    const record: AudioAssetRecord = {
      id: randomUUID(),
      encounterId: input.encounterId,
      storageKey: input.storageKey,
      mimeType: input.mimeType,
      sizeBytes: input.sizeBytes,
      durationSeconds: input.durationSeconds ?? null,
      sha256: input.sha256 ?? null,
      createdAt: new Date().toISOString(),
    };
    this.audioAssets.set(record.id, record);
    return { ...record };
  }

  async getAudioAsset(audioAssetId: string): Promise<AudioAssetRecord | null> {
    const a = this.audioAssets.get(audioAssetId);
    return a ? { ...a } : null;
  }

  async createTranscript(input: CreateTranscriptInput): Promise<TranscriptRecord> {
    const existing = await this.listTranscripts(input.encounterId);
    const nextVersion = existing.length > 0 ? existing[0].versionNumber + 1 : 1;
    const record: TranscriptRecord = {
      id: randomUUID(),
      encounterId: input.encounterId,
      audioAssetId: input.audioAssetId ?? null,
      versionNumber: nextVersion,
      sourceType: input.sourceType,
      languageCode: input.languageCode ?? null,
      rawText: input.rawText,
      postprocessedText: input.postprocessedText ?? null,
      createdAt: new Date().toISOString(),
    };
    this.transcripts.set(record.id, record);
    return { ...record };
  }

  async listTranscripts(encounterId: string): Promise<TranscriptRecord[]> {
    return Array.from(this.transcripts.values())
      .filter((t) => t.encounterId === encounterId)
      .sort((a, b) => b.versionNumber - a.versionNumber)
      .map((t) => ({ ...t }));
  }

  async getTranscript(transcriptId: string): Promise<TranscriptRecord | null> {
    const t = this.transcripts.get(transcriptId);
    return t ? { ...t } : null;
  }

  async createDraftVersion(input: CreateDraftVersionInput): Promise<{
    version: SOAPNoteVersionRecord;
    evidenceSpans: EvidenceSpanRecord[];
    safetyAlerts: SafetyAlertRecord[];
    billingSuggestions: BillingSuggestionRecord[];
  }> {
    const existing = await this.listNoteVersions(input.encounterId);
    const nextVersionNumber = existing.length > 0 ? existing[0].versionNumber + 1 : 1;

    // Mark prior unapproved drafts as superseded; never mutate approved rows
    for (const v of existing) {
      if (v.status === 'draft') {
        const stored = this.versions.get(v.id);
        if (stored) {
          this.versions.set(v.id, { ...stored, status: 'superseded' });
        }
      }
    }

    const now = new Date().toISOString();
    const version: SOAPNoteVersionRecord = {
      id: randomUUID(),
      encounterId: input.encounterId,
      transcriptId: input.transcriptId,
      versionNumber: nextVersionNumber,
      status: 'draft',
      soapPayload: structuredClone(input.soapPayload),
      documentationConfidence: input.soapPayload.documentation_confidence ?? null,
      contentSha256: input.contentSha256,
      createdBy: input.createdBy,
      approvedBy: null,
      approvedAt: null,
      attestationNote: null,
      parentVersionId: input.parentVersionId ?? null,
      createdAt: now,
    };
    this.versions.set(version.id, version);

    const spans: EvidenceSpanRecord[] = input.evidenceSpans.map((s) => ({
      ...s,
      id: randomUUID(),
      soapVersionId: version.id,
      createdAt: now,
    }));
    this.evidenceSpans.set(version.id, spans);

    const alerts: SafetyAlertRecord[] = input.safetyAlerts.map((a) => ({
      ...a,
      id: randomUUID(),
      soapVersionId: version.id,
      createdAt: now,
    }));
    this.safetyAlerts.set(version.id, alerts);

    const billing: BillingSuggestionRecord[] = input.billingSuggestions.map((b) => ({
      ...b,
      id: randomUUID(),
      soapVersionId: version.id,
      createdAt: now,
    }));
    this.billingSuggestions.set(version.id, billing);

    await this.updateEncounterStatus(input.encounterId, 'draft', version.id);

    return {
      version: structuredClone(version),
      evidenceSpans: structuredClone(spans),
      safetyAlerts: structuredClone(alerts),
      billingSuggestions: structuredClone(billing),
    };
  }

  async updateDraftVersion(
    versionId: string,
    patch: {
      soapPayload: SOAPNotePayload;
      contentSha256: string;
      expectedContentSha256?: string;
      billingSuggestions?: Array<Omit<BillingSuggestionRecord, 'id' | 'soapVersionId' | 'createdAt'>>;
      acknowledgedAlertIds?: string[];
      acknowledgedBy?: string;
    }
  ): Promise<SOAPNoteVersionRecord> {
    const existing = this.versions.get(versionId);
    if (!existing) {
      throw new ConflictError('Note version not found', 'NOT_FOUND');
    }
    if (existing.status === 'approved') {
      throw new ConflictError(
        'Approved note version is immutable; PATCH on an approved version is forbidden',
        'STALE_VERSION'
      );
    }
    if (existing.status !== 'draft' && existing.status !== 'in_review') {
      throw new ConflictError('Only draft or in_review note versions can be edited', 'STALE_VERSION');
    }
    if (
      patch.expectedContentSha256 &&
      existing.contentSha256 !== patch.expectedContentSha256.toLowerCase()
    ) {
      throw new ConflictError(
        'Concurrent edit conflict: expectedContentHash does not match current version',
        'STALE_VERSION'
      );
    }

    const updated: SOAPNoteVersionRecord = {
      ...existing,
      soapPayload: structuredClone(patch.soapPayload),
      documentationConfidence: patch.soapPayload.documentation_confidence ?? null,
      contentSha256: patch.contentSha256,
    };
    this.versions.set(versionId, updated);

    if (patch.billingSuggestions) {
      const now = new Date().toISOString();
      this.billingSuggestions.set(
        versionId,
        patch.billingSuggestions.map((b) => ({
          ...b,
          id: randomUUID(),
          soapVersionId: versionId,
          createdAt: now,
        }))
      );
    }

    if (patch.acknowledgedAlertIds && patch.acknowledgedBy) {
      const ackSet = new Set(patch.acknowledgedAlertIds);
      const now = new Date().toISOString();
      const alerts = this.safetyAlerts.get(versionId) || [];
      this.safetyAlerts.set(
        versionId,
        alerts.map((a) =>
          ackSet.has(a.id)
            ? { ...a, acknowledgedBy: patch.acknowledgedBy!, acknowledgedAt: now }
            : a
        )
      );
    }

    return structuredClone(updated);
  }

  async submitForReview(input: {
    encounterId: string;
    versionId: string;
  }): Promise<SOAPNoteVersionRecord> {
    const existing = this.versions.get(input.versionId);
    if (!existing || existing.encounterId !== input.encounterId) {
      throw new ConflictError('Note version not found for encounter', 'NOT_FOUND');
    }
    if (existing.status !== 'draft') {
      throw new ConflictError(
        `Cannot transition from '${existing.status}' to 'in_review'`,
        'STALE_VERSION'
      );
    }
    const updated: SOAPNoteVersionRecord = {
      ...existing,
      status: 'in_review',
    };
    this.versions.set(updated.id, updated);
    await this.updateEncounterStatus(input.encounterId, 'in_review', updated.id);
    return structuredClone(updated);
  }

  async approveVersion(input: {
    encounterId: string;
    versionId: string;
    expectedContentSha256: string;
    approvedBy: string;
    attestationNote?: string | null;
  }): Promise<SOAPNoteVersionRecord> {
    const existing = this.versions.get(input.versionId);
    if (!existing || existing.encounterId !== input.encounterId) {
      throw new ConflictError('Note version not found for encounter', 'NOT_FOUND');
    }
    if (existing.status === 'approved') {
      throw new ConflictError('Note version is already approved and immutable', 'STALE_VERSION');
    }
    if (existing.status !== 'draft' && existing.status !== 'in_review') {
      throw new ConflictError('Only draft or in_review versions can be approved', 'STALE_VERSION');
    }
    if (existing.contentSha256 !== input.expectedContentSha256.toLowerCase()) {
      throw new ConflictError(
        'Content hash mismatch: draft was modified or hash does not match active version',
        'STALE_VERSION'
      );
    }

    const encounter = this.encounters.get(input.encounterId);
    const now = new Date().toISOString();
    const approved: SOAPNoteVersionRecord = {
      ...existing,
      status: 'approved',
      approvedBy: input.approvedBy,
      approvedAt: now,
      attestationNote: input.attestationNote ?? null,
    };
    this.versions.set(approved.id, approved);
    this.noteApprovals.push({
      id: randomUUID(),
      clinicId: encounter?.clinicId || '',
      encounterId: input.encounterId,
      noteVersionId: approved.id,
      actorUserId: input.approvedBy,
      decision: 'approved',
      contentHash: approved.contentSha256,
      attestationNote: input.attestationNote ?? null,
      decidedAt: now,
    });
    await this.updateEncounterStatus(input.encounterId, 'approved', approved.id);
    return structuredClone(approved);
  }

  async rejectVersion(input: {
    encounterId: string;
    versionId: string;
    expectedContentSha256: string;
    rejectedBy: string;
    reason: string;
  }): Promise<SOAPNoteVersionRecord> {
    const existing = this.versions.get(input.versionId);
    if (!existing || existing.encounterId !== input.encounterId) {
      throw new ConflictError('Note version not found for encounter', 'NOT_FOUND');
    }
    if (existing.status !== 'draft' && existing.status !== 'in_review') {
      throw new ConflictError(
        `Cannot reject version in status '${existing.status}'`,
        'STALE_VERSION'
      );
    }
    if (existing.contentSha256 !== input.expectedContentSha256.toLowerCase()) {
      throw new ConflictError(
        'Content hash mismatch: version was modified before rejection',
        'STALE_VERSION'
      );
    }
    const encounter = this.encounters.get(input.encounterId);
    const now = new Date().toISOString();
    const rejected: SOAPNoteVersionRecord = {
      ...existing,
      status: 'rejected',
      rejectedBy: input.rejectedBy,
      rejectedAt: now,
      rejectionReason: input.reason,
    };
    this.versions.set(rejected.id, rejected);
    this.noteApprovals.push({
      id: randomUUID(),
      clinicId: encounter?.clinicId || '',
      encounterId: input.encounterId,
      noteVersionId: rejected.id,
      actorUserId: input.rejectedBy,
      decision: 'rejected',
      contentHash: rejected.contentSha256,
      attestationNote: input.reason,
      decidedAt: now,
    });
    await this.updateEncounterStatus(input.encounterId, 'rejected', rejected.id);
    return structuredClone(rejected);
  }

  async listNoteApprovals(encounterId: string): Promise<NoteApprovalRecord[]> {
    return structuredClone(
      this.noteApprovals
        .filter((a) => a.encounterId === encounterId)
        .sort((a, b) => b.decidedAt.localeCompare(a.decidedAt))
    );
  }

  async listNoteVersions(encounterId: string): Promise<SOAPNoteVersionRecord[]> {
    return Array.from(this.versions.values())
      .filter((v) => v.encounterId === encounterId)
      .sort((a, b) => b.versionNumber - a.versionNumber)
      .map((v) => structuredClone(v));
  }

  async getNoteVersion(versionId: string): Promise<SOAPNoteVersionRecord | null> {
    const v = this.versions.get(versionId);
    return v ? structuredClone(v) : null;
  }

  async getEvidenceSpans(versionId: string): Promise<EvidenceSpanRecord[]> {
    return structuredClone(this.evidenceSpans.get(versionId) || []);
  }

  async getSafetyAlerts(versionId: string): Promise<SafetyAlertRecord[]> {
    return structuredClone(this.safetyAlerts.get(versionId) || []);
  }

  async getBillingSuggestions(versionId: string): Promise<BillingSuggestionRecord[]> {
    return structuredClone(this.billingSuggestions.get(versionId) || []);
  }

  async recordModelRun(input: Omit<ModelRunRecord, 'id' | 'createdAt'>): Promise<ModelRunRecord> {
    const rec: ModelRunRecord = {
      ...input,
      id: randomUUID(),
      createdAt: new Date().toISOString(),
    };
    this.modelRuns.push(rec);
    return { ...rec };
  }

  async appendAuditLog(input: Omit<AuditLogRecord, 'id' | 'createdAt'>): Promise<AuditLogRecord> {
    const rec: AuditLogRecord = {
      ...input,
      id: randomUUID(),
      metadataJson: structuredClone(input.metadataJson),
      createdAt: new Date().toISOString(),
    };
    this.auditLogs.push(rec);
    return structuredClone(rec);
  }

  async listAuditLogs(
    clinicId: string,
    limit: number,
    offset: number
  ): Promise<{ logs: AuditLogRecord[]; total: number }> {
    const filtered = this.auditLogs
      .filter((l) => l.clinicId === clinicId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return {
      logs: structuredClone(filtered.slice(offset, offset + limit)),
      total: filtered.length,
    };
  }
}
