import { Pool } from 'pg';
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
import { ConflictError } from './memoryStore';
import { ClinicalStore, CreateDraftVersionInput, CreatePatientInput, CreateTranscriptInput, CreateUserInput } from './store';

function toIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return String(value);
}

function mapUser(row: Record<string, unknown>): AuthUser {
  return {
    id: String(row.id),
    clinicId: String(row.clinic_id),
    email: String(row.email),
    passwordHash: String(row.password_hash),
    role: row.role as UserRole,
    fullName: String(row.full_name),
    credentials: row.credentials ? String(row.credentials) : null,
    isActive: Boolean(row.is_active),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function mapPublicUser(row: Record<string, unknown>): PublicUserProfile {
  return {
    id: String(row.id),
    clinicId: String(row.clinic_id),
    email: String(row.email),
    role: row.role as UserRole,
    fullName: String(row.full_name),
    credentials: row.credentials ? String(row.credentials) : null,
    isActive: Boolean(row.is_active),
  };
}

function mapVersion(row: Record<string, unknown>): SOAPNoteVersionRecord {
  return {
    id: String(row.id),
    encounterId: String(row.encounter_id),
    transcriptId: row.transcript_id ? String(row.transcript_id) : null,
    versionNumber: Number(row.version_number),
    status: row.status as SOAPNoteVersionRecord['status'],
    soapPayload: row.soap_payload as SOAPNotePayload,
    documentationConfidence:
      (row.documentation_confidence as SOAPNotePayload['documentation_confidence']) ?? null,
    contentSha256: String(row.content_sha256),
    createdBy: row.created_by ? String(row.created_by) : null,
    approvedBy: row.approved_by ? String(row.approved_by) : null,
    approvedAt: row.approved_at ? toIso(row.approved_at) : null,
    attestationNote: row.attestation_note ? String(row.attestation_note) : null,
    parentVersionId: row.parent_version_id ? String(row.parent_version_id) : null,
    createdAt: toIso(row.created_at),
  };
}

export class PgClinicalStore implements ClinicalStore {
  readonly mode = 'postgres' as const;
  private readonly pool: Pool;
  private revokedTokensFallback = new Map<string, number>();

  constructor(databaseUrl: string) {
    this.pool = new Pool({
      connectionString: databaseUrl,
      max: 10,
      idleTimeoutMillis: 30000,
      ssl: databaseUrl.includes('localhost') || databaseUrl.includes('127.0.0.1')
        ? false
        : { rejectUnauthorized: true },
    });
  }

  getPool(): Pool {
    return this.pool;
  }

  async ping(): Promise<boolean> {
    const res = await this.pool.query('SELECT 1 AS ok');
    return res.rows[0]?.ok === 1;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }

  async findUserByEmail(email: string): Promise<AuthUser | null> {
    const res = await this.pool.query('SELECT * FROM users WHERE LOWER(email) = LOWER($1) LIMIT 1', [
      email.trim(),
    ]);
    return res.rows[0] ? mapUser(res.rows[0]) : null;
  }

  async findUserById(id: string): Promise<AuthUser | null> {
    const res = await this.pool.query('SELECT * FROM users WHERE id = $1 LIMIT 1', [id]);
    return res.rows[0] ? mapUser(res.rows[0]) : null;
  }

  async listClinicUsers(clinicId: string): Promise<PublicUserProfile[]> {
    const res = await this.pool.query(
      'SELECT id, clinic_id, email, role, full_name, credentials, is_active FROM users WHERE clinic_id = $1 ORDER BY created_at ASC',
      [clinicId]
    );
    return res.rows.map(mapPublicUser);
  }

  async createUser(input: CreateUserInput): Promise<PublicUserProfile> {
    try {
      const res = await this.pool.query(
        `INSERT INTO users (clinic_id, email, password_hash, role, full_name, credentials)
         VALUES ($1, LOWER($2), $3, $4, $5, $6)
         RETURNING id, clinic_id, email, role, full_name, credentials, is_active`,
        [
          input.clinicId,
          input.email.trim(),
          input.passwordHash,
          input.role,
          input.fullName,
          input.credentials ?? null,
        ]
      );
      return mapPublicUser(res.rows[0]);
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === '23505') {
        throw new ConflictError('User with this email already exists', 'EMAIL_EXISTS');
      }
      throw err;
    }
  }

  async updateUser(
    clinicId: string,
    userId: string,
    patch: { role?: UserRole; isActive?: boolean; credentials?: string | null }
  ): Promise<PublicUserProfile | null> {
    const res = await this.pool.query(
      `UPDATE users
       SET role = COALESCE($3, role),
           is_active = COALESCE($4, is_active),
           credentials = CASE WHEN $5::boolean THEN $6 ELSE credentials END,
           updated_at = NOW()
       WHERE id = $1 AND clinic_id = $2
       RETURNING id, clinic_id, email, role, full_name, credentials, is_active`,
      [
        userId,
        clinicId,
        patch.role ?? null,
        patch.isActive ?? null,
        patch.credentials !== undefined,
        patch.credentials ?? null,
      ]
    );
    return res.rows[0] ? mapPublicUser(res.rows[0]) : null;
  }

  async revokeToken(jti: string, expiresAtIso: string): Promise<void> {
    this.revokedTokensFallback.set(jti, Date.parse(expiresAtIso));
    await this.pool.query(
      `INSERT INTO revoked_tokens (jti, expires_at)
       VALUES ($1, $2::timestamptz)
       ON CONFLICT (jti) DO UPDATE SET expires_at = EXCLUDED.expires_at`,
      [jti, expiresAtIso]
    );
  }

  async isTokenRevoked(jti: string): Promise<boolean> {
    if (this.revokedTokensFallback.has(jti)) {
      return true;
    }
    const res = await this.pool.query(
      'SELECT 1 FROM revoked_tokens WHERE jti = $1 AND expires_at > NOW() LIMIT 1',
      [jti]
    );
    return (res.rowCount ?? 0) > 0;
  }

  async getClinic(clinicId: string): Promise<ClinicRecord | null> {
    const res = await this.pool.query('SELECT * FROM clinics WHERE id = $1 LIMIT 1', [clinicId]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      organizationId: String(r.organization_id),
      name: String(r.name),
      address: r.address ? String(r.address) : null,
      prescriptionHeader: r.prescription_header ? String(r.prescription_header) : null,
      isActive: Boolean(r.is_active),
      createdAt: toIso(r.created_at),
      updatedAt: toIso(r.updated_at),
    };
  }

  async updateClinic(
    clinicId: string,
    patch: { name?: string; address?: string | null; prescriptionHeader?: string | null }
  ): Promise<ClinicRecord | null> {
    const res = await this.pool.query(
      `UPDATE clinics
       SET name = COALESCE($2, name),
           address = CASE WHEN $3::boolean THEN $4 ELSE address END,
           prescription_header = CASE WHEN $5::boolean THEN $6 ELSE prescription_header END,
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        clinicId,
        patch.name ?? null,
        patch.address !== undefined,
        patch.address ?? null,
        patch.prescriptionHeader !== undefined,
        patch.prescriptionHeader ?? null,
      ]
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      organizationId: String(r.organization_id),
      name: String(r.name),
      address: r.address ? String(r.address) : null,
      prescriptionHeader: r.prescription_header ? String(r.prescription_header) : null,
      isActive: Boolean(r.is_active),
      createdAt: toIso(r.created_at),
      updatedAt: toIso(r.updated_at),
    };
  }

  private mapPatient(r: Record<string, unknown>): PatientRecord {
    return {
      id: String(r.id),
      clinicId: String(r.clinic_id),
      userId: r.user_id ? String(r.user_id) : null,
      mrn: r.mrn ? String(r.mrn) : null,
      fullName: String(r.full_name),
      dobOrAge: String(r.dob_or_age),
      sex: r.sex ? String(r.sex) : null,
      medicalHistory: r.medical_history ? String(r.medical_history) : null,
      currentMedications: r.current_medications ? String(r.current_medications) : null,
      knownAllergies: r.known_allergies ? String(r.known_allergies) : null,
      createdAt: toIso(r.created_at),
      updatedAt: toIso(r.updated_at),
    };
  }

  async listPatients(clinicId: string, query?: string): Promise<PatientRecord[]> {
    if (query && query.trim()) {
      const pattern = `%${query.trim()}%`;
      const res = await this.pool.query(
        `SELECT * FROM patients WHERE clinic_id = $1 AND (full_name ILIKE $2 OR COALESCE(mrn,'') ILIKE $2) ORDER BY created_at DESC`,
        [clinicId, pattern]
      );
      return res.rows.map((r) => this.mapPatient(r));
    }
    const res = await this.pool.query(
      'SELECT * FROM patients WHERE clinic_id = $1 ORDER BY created_at DESC',
      [clinicId]
    );
    return res.rows.map((r) => this.mapPatient(r));
  }

  async getPatient(patientId: string): Promise<PatientRecord | null> {
    const res = await this.pool.query('SELECT * FROM patients WHERE id = $1 LIMIT 1', [patientId]);
    return res.rows[0] ? this.mapPatient(res.rows[0]) : null;
  }

  async createPatient(input: CreatePatientInput): Promise<PatientRecord> {
    const res = await this.pool.query(
      `INSERT INTO patients (clinic_id, user_id, mrn, full_name, dob_or_age, sex, medical_history, current_medications, known_allergies)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING *`,
      [
        input.clinicId,
        input.userId ?? null,
        input.mrn ?? null,
        input.fullName,
        input.dobOrAge,
        input.sex ?? null,
        input.medicalHistory ?? null,
        input.currentMedications ?? null,
        input.knownAllergies ?? null,
      ]
    );
    return this.mapPatient(res.rows[0]);
  }

  async updatePatient(
    patientId: string,
    patch: Partial<CreatePatientInput>
  ): Promise<PatientRecord | null> {
    const res = await this.pool.query(
      `UPDATE patients
       SET mrn = COALESCE($2, mrn),
           full_name = COALESCE($3, full_name),
           dob_or_age = COALESCE($4, dob_or_age),
           sex = COALESCE($5, sex),
           medical_history = COALESCE($6, medical_history),
           current_medications = COALESCE($7, current_medications),
           known_allergies = COALESCE($8, known_allergies),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [
        patientId,
        patch.mrn ?? null,
        patch.fullName ?? null,
        patch.dobOrAge ?? null,
        patch.sex ?? null,
        patch.medicalHistory ?? null,
        patch.currentMedications ?? null,
        patch.knownAllergies ?? null,
      ]
    );
    return res.rows[0] ? this.mapPatient(res.rows[0]) : null;
  }

  private mapEncounter(r: Record<string, unknown>): EncounterRecord {
    return {
      id: String(r.id),
      clinicId: String(r.clinic_id),
      patientId: String(r.patient_id),
      createdBy: String(r.created_by),
      attendingDoctorId: r.attending_doctor_id ? String(r.attending_doctor_id) : null,
      encounterType: String(r.encounter_type),
      status: r.status as EncounterStatus,
      currentVersionId: r.current_version_id ? String(r.current_version_id) : null,
      createdAt: toIso(r.created_at),
      updatedAt: toIso(r.updated_at),
    };
  }

  async listEncounters(
    clinicId: string,
    filters?: { status?: EncounterStatus; patientId?: string }
  ): Promise<EncounterRecord[]> {
    const res = await this.pool.query(
      `SELECT * FROM encounters
       WHERE clinic_id = $1
         AND ($2::text IS NULL OR status = $2)
         AND ($3::uuid IS NULL OR patient_id = $3)
       ORDER BY created_at DESC`,
      [clinicId, filters?.status ?? null, filters?.patientId ?? null]
    );
    return res.rows.map((r) => this.mapEncounter(r));
  }

  async getEncounter(encounterId: string): Promise<EncounterRecord | null> {
    const res = await this.pool.query('SELECT * FROM encounters WHERE id = $1 LIMIT 1', [
      encounterId,
    ]);
    return res.rows[0] ? this.mapEncounter(res.rows[0]) : null;
  }

  async createEncounter(input: {
    clinicId: string;
    patientId: string;
    createdBy: string;
    attendingDoctorId?: string | null;
    encounterType: string;
  }): Promise<EncounterRecord> {
    const res = await this.pool.query(
      `INSERT INTO encounters (clinic_id, patient_id, created_by, attending_doctor_id, encounter_type, status)
       VALUES ($1, $2, $3, $4, $5, 'intake')
       RETURNING *`,
      [
        input.clinicId,
        input.patientId,
        input.createdBy,
        input.attendingDoctorId ?? null,
        input.encounterType,
      ]
    );
    return this.mapEncounter(res.rows[0]);
  }

  async updateEncounterStatus(
    encounterId: string,
    status: EncounterStatus,
    currentVersionId?: string | null
  ): Promise<EncounterRecord | null> {
    const res = await this.pool.query(
      `UPDATE encounters
       SET status = $2,
           current_version_id = COALESCE($3, current_version_id),
           updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [encounterId, status, currentVersionId ?? null]
    );
    return res.rows[0] ? this.mapEncounter(res.rows[0]) : null;
  }

  async deleteEncounter(encounterId: string): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('UPDATE encounters SET current_version_id = NULL WHERE id = $1', [
        encounterId,
      ]);
      await client.query('UPDATE soap_note_versions SET parent_version_id = NULL WHERE encounter_id = $1', [
        encounterId,
      ]);
      const res = await client.query('DELETE FROM encounters WHERE id = $1', [encounterId]);
      await client.query('COMMIT');
      return (res.rowCount ?? 0) > 0;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async createAudioAsset(input: {
    encounterId: string;
    storageKey: string;
    mimeType: string;
    sizeBytes: number;
    durationSeconds?: number | null;
    sha256?: string | null;
  }): Promise<AudioAssetRecord> {
    const res = await this.pool.query(
      `INSERT INTO audio_assets (encounter_id, storage_key, mime_type, size_bytes, duration_seconds, sha256)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [
        input.encounterId,
        input.storageKey,
        input.mimeType,
        input.sizeBytes,
        input.durationSeconds ?? null,
        input.sha256 ?? null,
      ]
    );
    const r = res.rows[0];
    return {
      id: String(r.id),
      encounterId: String(r.encounter_id),
      storageKey: String(r.storage_key),
      mimeType: String(r.mime_type),
      sizeBytes: Number(r.size_bytes),
      durationSeconds: r.duration_seconds !== null ? Number(r.duration_seconds) : null,
      sha256: r.sha256 ? String(r.sha256) : null,
      createdAt: toIso(r.created_at),
    };
  }

  async getAudioAsset(audioAssetId: string): Promise<AudioAssetRecord | null> {
    const res = await this.pool.query('SELECT * FROM audio_assets WHERE id = $1 LIMIT 1', [
      audioAssetId,
    ]);
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r.id),
      encounterId: String(r.encounter_id),
      storageKey: String(r.storage_key),
      mimeType: String(r.mime_type),
      sizeBytes: Number(r.size_bytes),
      durationSeconds: r.duration_seconds !== null ? Number(r.duration_seconds) : null,
      sha256: r.sha256 ? String(r.sha256) : null,
      createdAt: toIso(r.created_at),
    };
  }

  private mapTranscript(r: Record<string, unknown>): TranscriptRecord {
    return {
      id: String(r.id),
      encounterId: String(r.encounter_id),
      audioAssetId: r.audio_asset_id ? String(r.audio_asset_id) : null,
      versionNumber: Number(r.version_number),
      sourceType: r.source_type as 'manual' | 'asr',
      languageCode: r.language_code ? String(r.language_code) : null,
      rawText: String(r.raw_text),
      postprocessedText: r.postprocessed_text ? String(r.postprocessed_text) : null,
      createdAt: toIso(r.created_at),
    };
  }

  async createTranscript(input: CreateTranscriptInput): Promise<TranscriptRecord> {
    const res = await this.pool.query(
      `INSERT INTO transcripts (encounter_id, audio_asset_id, version_number, source_type, language_code, raw_text, postprocessed_text)
       VALUES (
         $1,
         $2,
         COALESCE((SELECT MAX(version_number) + 1 FROM transcripts WHERE encounter_id = $1), 1),
         $3, $4, $5, $6
       )
       RETURNING *`,
      [
        input.encounterId,
        input.audioAssetId ?? null,
        input.sourceType,
        input.languageCode ?? null,
        input.rawText,
        input.postprocessedText ?? null,
      ]
    );
    return this.mapTranscript(res.rows[0]);
  }

  async listTranscripts(encounterId: string): Promise<TranscriptRecord[]> {
    const res = await this.pool.query(
      'SELECT * FROM transcripts WHERE encounter_id = $1 ORDER BY version_number DESC',
      [encounterId]
    );
    return res.rows.map((r) => this.mapTranscript(r));
  }

  async getTranscript(transcriptId: string): Promise<TranscriptRecord | null> {
    const res = await this.pool.query('SELECT * FROM transcripts WHERE id = $1 LIMIT 1', [
      transcriptId,
    ]);
    return res.rows[0] ? this.mapTranscript(res.rows[0]) : null;
  }

  async createDraftVersion(input: CreateDraftVersionInput): Promise<{
    version: SOAPNoteVersionRecord;
    evidenceSpans: EvidenceSpanRecord[];
    safetyAlerts: SafetyAlertRecord[];
    billingSuggestions: BillingSuggestionRecord[];
  }> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        `UPDATE soap_note_versions SET status = 'superseded' WHERE encounter_id = $1 AND status = 'draft'`,
        [input.encounterId]
      );
      const verRes = await client.query(
        `INSERT INTO soap_note_versions (
           encounter_id, transcript_id, version_number, status, soap_payload,
           documentation_confidence, content_sha256, created_by, parent_version_id
         )
         VALUES (
           $1,
           $2,
           COALESCE((SELECT MAX(version_number) + 1 FROM soap_note_versions WHERE encounter_id = $1), 1),
           'draft',
           $3::jsonb,
           $4::jsonb,
           $5,
           $6,
           $7
         )
         RETURNING *`,
        [
          input.encounterId,
          input.transcriptId,
          JSON.stringify(input.soapPayload),
          input.soapPayload.documentation_confidence
            ? JSON.stringify(input.soapPayload.documentation_confidence)
            : null,
          input.contentSha256,
          input.createdBy,
          input.parentVersionId ?? null,
        ]
      );
      const version = mapVersion(verRes.rows[0]);

      const evidenceSpans: EvidenceSpanRecord[] = [];
      for (const s of input.evidenceSpans) {
        const sr = await client.query(
          `INSERT INTO clinical_evidence_spans (
             soap_version_id, transcript_id, section, claim_path, claim_text,
             source_quote, start_offset, end_offset, epistemic_status, temporality, provenance, verification_status
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
          [
            version.id,
            s.transcriptId,
            s.section,
            s.claimPath,
            s.claimText,
            s.sourceQuote,
            s.startOffset,
            s.endOffset,
            s.epistemicStatus,
            s.temporality,
            s.provenance,
            s.verificationStatus,
          ]
        );
        const r = sr.rows[0];
        evidenceSpans.push({
          id: String(r.id),
          soapVersionId: String(r.soap_version_id),
          transcriptId: r.transcript_id ? String(r.transcript_id) : null,
          section: r.section,
          claimPath: String(r.claim_path),
          claimText: String(r.claim_text),
          sourceQuote: r.source_quote ? String(r.source_quote) : null,
          startOffset: r.start_offset !== null ? Number(r.start_offset) : null,
          endOffset: r.end_offset !== null ? Number(r.end_offset) : null,
          epistemicStatus: r.epistemic_status,
          temporality: r.temporality,
          provenance: r.provenance,
          verificationStatus: r.verification_status,
          createdAt: toIso(r.created_at),
        });
      }

      const safetyAlerts: SafetyAlertRecord[] = [];
      for (const a of input.safetyAlerts) {
        const ar = await client.query(
          `INSERT INTO safety_alerts (soap_version_id, alert_type, severity, message, source)
           VALUES ($1,$2,$3,$4,$5) RETURNING *`,
          [version.id, a.alertType, a.severity, a.message, a.source]
        );
        const r = ar.rows[0];
        safetyAlerts.push({
          id: String(r.id),
          soapVersionId: String(r.soap_version_id),
          alertType: String(r.alert_type),
          severity: r.severity,
          message: String(r.message),
          source: String(r.source),
          acknowledgedBy: r.acknowledged_by ? String(r.acknowledged_by) : null,
          acknowledgedAt: r.acknowledged_at ? toIso(r.acknowledged_at) : null,
          createdAt: toIso(r.created_at),
        });
      }

      const billingSuggestions: BillingSuggestionRecord[] = [];
      for (const b of input.billingSuggestions) {
        const br = await client.query(
          `INSERT INTO billing_suggestions (
             soap_version_id, code_system, code, description, confidence, rationale, is_confirmed_by_doctor, verify_before_billing
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE) RETURNING *`,
          [
            version.id,
            b.codeSystem,
            b.code,
            b.description,
            b.confidence,
            b.rationale,
            b.isConfirmedByDoctor,
          ]
        );
        const r = br.rows[0];
        billingSuggestions.push({
          id: String(r.id),
          soapVersionId: String(r.soap_version_id),
          codeSystem: r.code_system,
          code: String(r.code),
          description: String(r.description),
          confidence: r.confidence ? String(r.confidence) : null,
          rationale: r.rationale ? String(r.rationale) : null,
          isConfirmedByDoctor: Boolean(r.is_confirmed_by_doctor),
          verifyBeforeBilling: true,
          createdAt: toIso(r.created_at),
        });
      }

      await client.query(
        `UPDATE encounters SET status = 'draft', current_version_id = $2, updated_at = NOW() WHERE id = $1`,
        [input.encounterId, version.id]
      );
      await client.query('COMMIT');
      return { version, evidenceSpans, safetyAlerts, billingSuggestions };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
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
    const existing = await this.getNoteVersion(versionId);
    if (!existing) throw new ConflictError('Note version not found', 'NOT_FOUND');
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

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query(
        `UPDATE soap_note_versions
         SET soap_payload = $2::jsonb,
             documentation_confidence = $3::jsonb,
             content_sha256 = $4,
             updated_at = NOW()
         WHERE id = $1 AND status IN ('draft', 'in_review')
           AND ($5::text IS NULL OR content_sha256 = $5)
         RETURNING *`,
        [
          versionId,
          JSON.stringify(patch.soapPayload),
          patch.soapPayload.documentation_confidence
            ? JSON.stringify(patch.soapPayload.documentation_confidence)
            : null,
          patch.contentSha256,
          patch.expectedContentSha256 ? patch.expectedContentSha256.toLowerCase() : null,
        ]
      );
      if (!res.rows[0]) {
        throw new ConflictError('Concurrent edit conflict detected', 'STALE_VERSION');
      }

      if (patch.billingSuggestions) {
        await client.query('DELETE FROM billing_suggestions WHERE soap_version_id = $1', [versionId]);
        for (const b of patch.billingSuggestions) {
          await client.query(
            `INSERT INTO billing_suggestions (
               soap_version_id, code_system, code, description, confidence, rationale, is_confirmed_by_doctor, verify_before_billing
             ) VALUES ($1,$2,$3,$4,$5,$6,$7,TRUE)`,
            [
              versionId,
              b.codeSystem,
              b.code,
              b.description,
              b.confidence,
              b.rationale,
              b.isConfirmedByDoctor,
            ]
          );
        }
      }

      if (patch.acknowledgedAlertIds?.length && patch.acknowledgedBy) {
        await client.query(
          `UPDATE safety_alerts SET acknowledged_by = $2, acknowledged_at = NOW()
           WHERE soap_version_id = $1 AND id = ANY($3::uuid[])`,
          [versionId, patch.acknowledgedBy, patch.acknowledgedAlertIds]
        );
      }

      await client.query('COMMIT');
      return mapVersion(res.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async submitForReview(input: {
    encounterId: string;
    versionId: string;
  }): Promise<SOAPNoteVersionRecord> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query(
        `UPDATE soap_note_versions
         SET status = 'in_review', updated_at = NOW()
         WHERE id = $1 AND encounter_id = $2 AND status = 'draft'
         RETURNING *`,
        [input.versionId, input.encounterId]
      );
      if (!res.rows[0]) {
        throw new ConflictError('Version must be in draft status to submit for review', 'STALE_VERSION');
      }
      await client.query(
        `UPDATE encounters SET status = 'in_review', current_version_id = $2, updated_at = NOW() WHERE id = $1`,
        [input.encounterId, input.versionId]
      );
      await client.query('COMMIT');
      return mapVersion(res.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async approveVersion(input: {
    encounterId: string;
    versionId: string;
    expectedContentSha256: string;
    approvedBy: string;
    attestationNote?: string | null;
  }): Promise<SOAPNoteVersionRecord> {
    const existing = await this.getNoteVersion(input.versionId);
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

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query(
        `UPDATE soap_note_versions
         SET status = 'approved',
             approved_by = $2,
             approved_at = NOW(),
             attestation_note = $3,
             updated_at = NOW()
         WHERE id = $1 AND encounter_id = $4 AND status IN ('draft', 'in_review') AND content_sha256 = $5
         RETURNING *`,
        [
          input.versionId,
          input.approvedBy,
          input.attestationNote ?? null,
          input.encounterId,
          input.expectedContentSha256.toLowerCase(),
        ]
      );
      if (!res.rows[0]) {
        throw new ConflictError('Approval failed due to concurrent version change', 'STALE_VERSION');
      }
      const encRes = await client.query('SELECT clinic_id FROM encounters WHERE id = $1', [
        input.encounterId,
      ]);
      const clinicId = encRes.rows[0]?.clinic_id;
      if (clinicId) {
        await client.query(
          `INSERT INTO note_approvals (clinic_id, encounter_id, note_version_id, actor_user_id, decision, content_hash, attestation_note)
           VALUES ($1,$2,$3,$4,'approved',$5,$6)`,
          [
            clinicId,
            input.encounterId,
            input.versionId,
            input.approvedBy,
            input.expectedContentSha256.toLowerCase(),
            input.attestationNote ?? null,
          ]
        );
      }
      await client.query(
        `UPDATE encounters SET status = 'approved', current_version_id = $2, updated_at = NOW() WHERE id = $1`,
        [input.encounterId, input.versionId]
      );
      await client.query('COMMIT');
      return mapVersion(res.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async rejectVersion(input: {
    encounterId: string;
    versionId: string;
    expectedContentSha256: string;
    rejectedBy: string;
    reason: string;
  }): Promise<SOAPNoteVersionRecord> {
    const existing = await this.getNoteVersion(input.versionId);
    if (!existing || existing.encounterId !== input.encounterId) {
      throw new ConflictError('Note version not found for encounter', 'NOT_FOUND');
    }
    if (existing.status !== 'draft' && existing.status !== 'in_review') {
      throw new ConflictError(`Cannot reject version in status '${existing.status}'`, 'STALE_VERSION');
    }
    if (existing.contentSha256 !== input.expectedContentSha256.toLowerCase()) {
      throw new ConflictError('Content hash mismatch before rejection', 'STALE_VERSION');
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query(
        `UPDATE soap_note_versions
         SET status = 'rejected',
             rejected_by = $2,
             rejected_at = NOW(),
             rejection_reason = $3,
             updated_at = NOW()
         WHERE id = $1 AND encounter_id = $4 AND status IN ('draft', 'in_review') AND content_sha256 = $5
         RETURNING *`,
        [
          input.versionId,
          input.rejectedBy,
          input.reason,
          input.encounterId,
          input.expectedContentSha256.toLowerCase(),
        ]
      );
      if (!res.rows[0]) {
        throw new ConflictError('Rejection failed due to concurrent version change', 'STALE_VERSION');
      }
      const encRes = await client.query('SELECT clinic_id FROM encounters WHERE id = $1', [
        input.encounterId,
      ]);
      const clinicId = encRes.rows[0]?.clinic_id;
      if (clinicId) {
        await client.query(
          `INSERT INTO note_approvals (clinic_id, encounter_id, note_version_id, actor_user_id, decision, content_hash, attestation_note)
           VALUES ($1,$2,$3,$4,'rejected',$5,$6)`,
          [
            clinicId,
            input.encounterId,
            input.versionId,
            input.rejectedBy,
            input.expectedContentSha256.toLowerCase(),
            input.reason,
          ]
        );
      }
      await client.query(
        `UPDATE encounters SET status = 'rejected', current_version_id = $2, updated_at = NOW() WHERE id = $1`,
        [input.encounterId, input.versionId]
      );
      await client.query('COMMIT');
      return mapVersion(res.rows[0]);
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async listNoteApprovals(encounterId: string): Promise<NoteApprovalRecord[]> {
    const res = await this.pool.query(
      'SELECT * FROM note_approvals WHERE encounter_id = $1 ORDER BY decided_at DESC',
      [encounterId]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      clinicId: String(r.clinic_id),
      encounterId: String(r.encounter_id),
      noteVersionId: String(r.note_version_id),
      actorUserId: String(r.actor_user_id),
      decision: r.decision as 'approved' | 'rejected',
      contentHash: String(r.content_hash),
      attestationNote: r.attestation_note ? String(r.attestation_note) : null,
      decidedAt: toIso(r.decided_at),
    }));
  }

  async listNoteVersions(encounterId: string): Promise<SOAPNoteVersionRecord[]> {
    const res = await this.pool.query(
      'SELECT * FROM soap_note_versions WHERE encounter_id = $1 ORDER BY version_number DESC',
      [encounterId]
    );
    return res.rows.map(mapVersion);
  }

  async getNoteVersion(versionId: string): Promise<SOAPNoteVersionRecord | null> {
    const res = await this.pool.query('SELECT * FROM soap_note_versions WHERE id = $1 LIMIT 1', [
      versionId,
    ]);
    return res.rows[0] ? mapVersion(res.rows[0]) : null;
  }

  async getEvidenceSpans(versionId: string): Promise<EvidenceSpanRecord[]> {
    const res = await this.pool.query(
      'SELECT * FROM clinical_evidence_spans WHERE soap_version_id = $1 ORDER BY created_at ASC',
      [versionId]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      soapVersionId: String(r.soap_version_id),
      transcriptId: r.transcript_id ? String(r.transcript_id) : null,
      section: r.section,
      claimPath: String(r.claim_path),
      claimText: String(r.claim_text),
      sourceQuote: r.source_quote ? String(r.source_quote) : null,
      startOffset: r.start_offset !== null ? Number(r.start_offset) : null,
      endOffset: r.end_offset !== null ? Number(r.end_offset) : null,
      epistemicStatus: r.epistemic_status,
      temporality: r.temporality,
      provenance: r.provenance,
      verificationStatus: r.verification_status,
      createdAt: toIso(r.created_at),
    }));
  }

  async getSafetyAlerts(versionId: string): Promise<SafetyAlertRecord[]> {
    const res = await this.pool.query(
      'SELECT * FROM safety_alerts WHERE soap_version_id = $1 ORDER BY created_at ASC',
      [versionId]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      soapVersionId: String(r.soap_version_id),
      alertType: String(r.alert_type),
      severity: r.severity,
      message: String(r.message),
      source: String(r.source),
      acknowledgedBy: r.acknowledged_by ? String(r.acknowledged_by) : null,
      acknowledgedAt: r.acknowledged_at ? toIso(r.acknowledged_at) : null,
      createdAt: toIso(r.created_at),
    }));
  }

  async getBillingSuggestions(versionId: string): Promise<BillingSuggestionRecord[]> {
    const res = await this.pool.query(
      'SELECT * FROM billing_suggestions WHERE soap_version_id = $1 ORDER BY created_at ASC',
      [versionId]
    );
    return res.rows.map((r) => ({
      id: String(r.id),
      soapVersionId: String(r.soap_version_id),
      codeSystem: r.code_system,
      code: String(r.code),
      description: String(r.description),
      confidence: r.confidence ? String(r.confidence) : null,
      rationale: r.rationale ? String(r.rationale) : null,
      isConfirmedByDoctor: Boolean(r.is_confirmed_by_doctor),
      verifyBeforeBilling: true,
      createdAt: toIso(r.created_at),
    }));
  }

  async recordModelRun(input: Omit<ModelRunRecord, 'id' | 'createdAt'>): Promise<ModelRunRecord> {
    const res = await this.pool.query(
      `INSERT INTO model_runs (encounter_id, stage, adapter_name, model_id, checkpoint_version, prompt_version, latency_ms, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [
        input.encounterId,
        input.stage,
        input.adapterName,
        input.modelId,
        input.checkpointVersion,
        input.promptVersion,
        input.latencyMs,
        input.status,
      ]
    );
    const r = res.rows[0];
    return {
      id: String(r.id),
      encounterId: r.encounter_id ? String(r.encounter_id) : null,
      stage: r.stage,
      adapterName: String(r.adapter_name),
      modelId: String(r.model_id),
      checkpointVersion: r.checkpoint_version ? String(r.checkpoint_version) : null,
      promptVersion: r.prompt_version ? String(r.prompt_version) : null,
      latencyMs: Number(r.latency_ms),
      status: r.status,
      createdAt: toIso(r.created_at),
    };
  }

  async appendAuditLog(input: Omit<AuditLogRecord, 'id' | 'createdAt'>): Promise<AuditLogRecord> {
    const res = await this.pool.query(
      `INSERT INTO audit_logs (clinic_id, actor_user_id, actor_role, action, resource_type, resource_id, metadata_json, ip_hash)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8) RETURNING *`,
      [
        input.clinicId,
        input.actorUserId,
        input.actorRole,
        input.action,
        input.resourceType,
        input.resourceId,
        JSON.stringify(input.metadataJson || {}),
        input.ipHash,
      ]
    );
    const r = res.rows[0];
    return {
      id: String(r.id),
      clinicId: String(r.clinic_id),
      actorUserId: r.actor_user_id ? String(r.actor_user_id) : null,
      actorRole: r.actor_role ? String(r.actor_role) : null,
      action: String(r.action),
      resourceType: String(r.resource_type),
      resourceId: String(r.resource_id),
      metadataJson: (r.metadata_json as Record<string, unknown>) || {},
      ipHash: r.ip_hash ? String(r.ip_hash) : null,
      createdAt: toIso(r.created_at),
    };
  }

  async listAuditLogs(
    clinicId: string,
    limit: number,
    offset: number
  ): Promise<{ logs: AuditLogRecord[]; total: number }> {
    const [rowsRes, countRes] = await Promise.all([
      this.pool.query(
        'SELECT * FROM audit_logs WHERE clinic_id = $1 ORDER BY created_at DESC LIMIT $2 OFFSET $3',
        [clinicId, limit, offset]
      ),
      this.pool.query('SELECT COUNT(*)::int AS total FROM audit_logs WHERE clinic_id = $1', [
        clinicId,
      ]),
    ]);
    return {
      logs: rowsRes.rows.map((r) => ({
        id: String(r.id),
        clinicId: String(r.clinic_id),
        actorUserId: r.actor_user_id ? String(r.actor_user_id) : null,
        actorRole: r.actor_role ? String(r.actor_role) : null,
        action: String(r.action),
        resourceType: String(r.resource_type),
        resourceId: String(r.resource_id),
        metadataJson: (r.metadata_json as Record<string, unknown>) || {},
        ipHash: r.ip_hash ? String(r.ip_hash) : null,
        createdAt: toIso(r.created_at),
      })),
      total: Number(countRes.rows[0]?.total || 0),
    };
  }
}
