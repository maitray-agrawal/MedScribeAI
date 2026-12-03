import crypto from 'node:crypto';
import { Pool, type PoolConfig } from 'pg';
import type { DocumentationConfidence, SOAPNote } from '../../types';
import { HttpError, ImmutableNoteVersionError } from '../middleware/errorHandler';
import type {
  AuditLogRecord,
  AudioAssetRecord,
  BillingSuggestionRecord,
  Clinic,
  ClinicalEvidenceSpanRecord,
  EncounterRecordV1,
  EncounterStatus,
  ModelRunRecord,
  NoteVersionStatus,
  PatientRecord,
  SafetyAlertRecord,
  SoapNoteVersionRecord,
  TranscriptRecord,
  UserRecord,
  UserRole,
} from '../types';
import type { ClinicalRepository } from './clinicalRepository';
import { POSTGRES_QUERIES } from './postgresSqlQueries';

export interface PgQueryResult<R extends Record<string, unknown> = Record<string, unknown>> {
  rows: R[];
  rowCount: number | null;
}

export interface PgQueryable {
  query<R extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    values?: readonly unknown[]
  ): Promise<PgQueryResult<R>>;
}

export interface PgClientLike extends PgQueryable {
  release(err?: Error | boolean): void;
}

export interface PgPoolLike extends PgQueryable {
  connect(): Promise<PgClientLike>;
  end(): Promise<void>;
  on?(event: 'error', listener: (err: Error) => void): unknown;
}

export interface PostgresClinicalRepositoryOptions {
  connectionString?: string;
  pool?: PgPoolLike;
  poolConfig?: Omit<PoolConfig, 'connectionString'>;
  ssl?: PoolConfig['ssl'];
  onError?: (sanitizedError: { code?: string; message: string }) => void;
}

interface PgDatabaseError {
  code?: string;
  constraint?: string;
  message?: string;
}

function toIsoString(value: unknown): string {
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (typeof value === 'string') {
    return value;
  }
  return new Date().toISOString();
}

function toNullableIsoString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return toIsoString(value);
}

function parseJsonValue<T>(value: unknown, fallback: T): T {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return value as T;
}

function escapeLikePattern(term: string): string {
  return term.replace(/[\\%_]/g, '\\$&');
}

function resolveSslConfig(
  connectionString: string,
  explicitSsl?: PoolConfig['ssl']
): PoolConfig['ssl'] {
  if (explicitSsl !== undefined) {
    return explicitSsl;
  }
  if (/sslmode=disable/i.test(connectionString)) {
    return false;
  }
  if (/sslmode=(require|verify-ca|verify-full)|neon\.tech/i.test(connectionString)) {
    return { rejectUnauthorized: true };
  }
  return undefined;
}

function mapPgError(err: unknown): never {
  if (err instanceof HttpError) {
    throw err;
  }
  const pgErr = (typeof err === 'object' && err !== null ? err : {}) as PgDatabaseError;
  const msg = String(pgErr.message || '');
  if (pgErr.code === '23514' && /immutable record violation/i.test(msg)) {
    throw new ImmutableNoteVersionError();
  }
  if (pgErr.code === '23505') {
    if (
      pgErr.constraint === 'soap_note_versions_encounter_id_version_number_key' ||
      /soap_note_versions|version_number/i.test(`${pgErr.constraint || ''} ${msg}`)
    ) {
      throw new HttpError(
        409,
        'CONCURRENT_VERSION_CONFLICT',
        'Concurrent note version conflict detected; reload the latest version and retry.'
      );
    }
    throw new HttpError(409, 'DUPLICATE_RECORD', 'A record with this unique identifier already exists.');
  }
  if (pgErr.code === '23503') {
    throw new HttpError(
      400,
      'REFERENTIAL_INTEGRITY_ERROR',
      'Referenced clinical record does not exist.'
    );
  }
  throw err instanceof Error ? err : new Error('Database operation failed.');
}

function mapClinicRow(row: Record<string, unknown>): Clinic {
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    name: String(row.name),
    address: row.address === null || row.address === undefined ? null : String(row.address),
    prescriptionHeader: parseJsonValue<Record<string, unknown>>(row.prescription_header, {}),
    status: (row.status as Clinic['status']) || 'active',
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

function mapUserRow(row: Record<string, unknown>): UserRecord {
  return {
    id: String(row.id),
    clinicId: String(row.clinic_id),
    email: String(row.email),
    passwordHash: String(row.password_hash),
    role: row.role as UserRole,
    fullName: String(row.full_name),
    credentials:
      row.credentials === null || row.credentials === undefined ? null : String(row.credentials),
    isActive: Boolean(row.is_active),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

function mapPatientRow(row: Record<string, unknown>): PatientRecord {
  return {
    id: String(row.id),
    clinicId: String(row.clinic_id),
    userId: row.user_id === null || row.user_id === undefined ? null : String(row.user_id),
    mrn: row.mrn === null || row.mrn === undefined ? null : String(row.mrn),
    fullName: String(row.full_name),
    dobOrAge: String(row.dob_or_age),
    sex: row.sex === null || row.sex === undefined ? null : String(row.sex),
    medicalHistory:
      row.medical_history === null || row.medical_history === undefined
        ? null
        : String(row.medical_history),
    currentMedications:
      row.current_medications === null || row.current_medications === undefined
        ? null
        : String(row.current_medications),
    knownAllergies:
      row.known_allergies === null || row.known_allergies === undefined
        ? null
        : String(row.known_allergies),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

function mapEncounterRow(row: Record<string, unknown>): EncounterRecordV1 {
  return {
    id: String(row.id),
    clinicId: String(row.clinic_id),
    patientId: String(row.patient_id),
    createdBy: String(row.created_by),
    attendingDoctorId:
      row.attending_doctor_id === null || row.attending_doctor_id === undefined
        ? null
        : String(row.attending_doctor_id),
    encounterType: String(row.encounter_type),
    status: row.status as EncounterStatus,
    currentVersionId:
      row.current_version_id === null || row.current_version_id === undefined
        ? null
        : String(row.current_version_id),
    createdAt: toIsoString(row.created_at),
    updatedAt: toIsoString(row.updated_at),
  };
}

function mapAudioAssetRow(row: Record<string, unknown>): AudioAssetRecord {
  return {
    id: String(row.id),
    encounterId: String(row.encounter_id),
    storageKey: String(row.storage_key),
    mimeType: String(row.mime_type),
    sizeBytes: Number(row.size_bytes),
    durationSeconds:
      row.duration_seconds === null || row.duration_seconds === undefined
        ? null
        : Number(row.duration_seconds),
    sha256: row.sha256 === null || row.sha256 === undefined ? null : String(row.sha256),
    createdAt: toIsoString(row.created_at),
  };
}

function mapTranscriptRow(row: Record<string, unknown>): TranscriptRecord {
  return {
    id: String(row.id),
    encounterId: String(row.encounter_id),
    audioAssetId:
      row.audio_asset_id === null || row.audio_asset_id === undefined
        ? null
        : String(row.audio_asset_id),
    versionNumber: Number(row.version_number),
    sourceType: row.source_type as 'manual' | 'asr',
    languageCode: String(row.language_code),
    rawText: String(row.raw_text),
    normalizedText: String(row.normalized_text),
    createdAt: toIsoString(row.created_at),
  };
}

function mapNoteVersionRow(row: Record<string, unknown>): SoapNoteVersionRecord {
  return {
    id: String(row.id),
    encounterId: String(row.encounter_id),
    transcriptId:
      row.transcript_id === null || row.transcript_id === undefined
        ? null
        : String(row.transcript_id),
    versionNumber: Number(row.version_number),
    status: row.status as NoteVersionStatus,
    soapPayload: parseJsonValue<SOAPNote>(row.soap_payload, {} as SOAPNote),
    documentationConfidence:
      row.documentation_confidence === null || row.documentation_confidence === undefined
        ? null
        : parseJsonValue<DocumentationConfidence | null>(row.documentation_confidence, null),
    contentSha256:
      row.content_sha256 === null || row.content_sha256 === undefined
        ? null
        : String(row.content_sha256),
    approvedBy:
      row.approved_by === null || row.approved_by === undefined ? null : String(row.approved_by),
    approvedAt: toNullableIsoString(row.approved_at),
    rejectedBy:
      row.rejected_by === null || row.rejected_by === undefined ? null : String(row.rejected_by),
    rejectedAt: toNullableIsoString(row.rejected_at),
    rejectionReason:
      row.rejection_reason === null || row.rejection_reason === undefined
        ? null
        : String(row.rejection_reason),
    parentVersionId:
      row.parent_version_id === null || row.parent_version_id === undefined
        ? null
        : String(row.parent_version_id),
    provenance: row.provenance as 'ai_extracted' | 'clinician_edited',
    createdBy: String(row.created_by),
    createdAt: toIsoString(row.created_at),
  };
}

function mapEvidenceSpanRow(row: Record<string, unknown>): ClinicalEvidenceSpanRecord {
  return {
    id: String(row.id),
    soapVersionId: String(row.soap_version_id),
    transcriptId: String(row.transcript_id),
    section: row.section as ClinicalEvidenceSpanRecord['section'],
    claimPath: String(row.claim_path),
    claimText: String(row.claim_text),
    sourceQuote:
      row.source_quote === null || row.source_quote === undefined ? null : String(row.source_quote),
    startOffset:
      row.start_offset === null || row.start_offset === undefined ? null : Number(row.start_offset),
    endOffset:
      row.end_offset === null || row.end_offset === undefined ? null : Number(row.end_offset),
    verificationStatus: row.verification_status as ClinicalEvidenceSpanRecord['verificationStatus'],
    epistemicStatus: row.epistemic_status as ClinicalEvidenceSpanRecord['epistemicStatus'],
    temporality: row.temporality as ClinicalEvidenceSpanRecord['temporality'],
    provenance: row.provenance as ClinicalEvidenceSpanRecord['provenance'],
    createdAt: toIsoString(row.created_at),
  };
}

function mapSafetyAlertRow(row: Record<string, unknown>): SafetyAlertRecord {
  return {
    id: String(row.id),
    soapVersionId: String(row.soap_version_id),
    alertType: row.alert_type as SafetyAlertRecord['alertType'],
    severity: row.severity as SafetyAlertRecord['severity'],
    message: String(row.message),
    acknowledged: Boolean(row.acknowledged),
    acknowledgedBy:
      row.acknowledged_by === null || row.acknowledged_by === undefined
        ? null
        : String(row.acknowledged_by),
    acknowledgedAt: toNullableIsoString(row.acknowledged_at),
    createdAt: toIsoString(row.created_at),
  };
}

function mapBillingSuggestionRow(row: Record<string, unknown>): BillingSuggestionRecord {
  return {
    id: String(row.id),
    soapVersionId: String(row.soap_version_id),
    codeType: row.code_type as BillingSuggestionRecord['codeType'],
    code: String(row.code),
    description: String(row.description),
    confidence:
      row.confidence === null || row.confidence === undefined ? null : String(row.confidence),
    rationale:
      row.rationale === null || row.rationale === undefined ? null : String(row.rationale),
    isConfirmedByDoctor: Boolean(row.is_confirmed_by_doctor),
    label: row.label ? String(row.label) : 'AI Suggestion - Verify before billing',
    createdAt: toIsoString(row.created_at),
  };
}

function mapModelRunRow(row: Record<string, unknown>): ModelRunRecord {
  return {
    id: String(row.id),
    encounterId: String(row.encounter_id),
    stage: row.stage as ModelRunRecord['stage'],
    adapterName: String(row.adapter_name),
    modelId: String(row.model_id),
    checkpointVersion:
      row.checkpoint_version === null || row.checkpoint_version === undefined
        ? null
        : String(row.checkpoint_version),
    promptVersion: String(row.prompt_version),
    latencyMs: Number(row.latency_ms),
    status: row.status as 'succeeded' | 'failed',
    createdAt: toIsoString(row.created_at),
  };
}

function mapAuditLogRow(row: Record<string, unknown>): AuditLogRecord {
  return {
    id: String(row.id),
    clinicId: String(row.clinic_id),
    actorUserId: String(row.actor_user_id),
    actorRole: row.actor_role as UserRole,
    action: String(row.action),
    resourceType: String(row.resource_type),
    resourceId: String(row.resource_id),
    metadata: parseJsonValue<Record<string, unknown>>(row.metadata_json, {}),
    ipHash: row.ip_hash === null || row.ip_hash === undefined ? null : String(row.ip_hash),
    requestId:
      row.request_id === null || row.request_id === undefined ? null : String(row.request_id),
    createdAt: toIsoString(row.created_at),
  };
}

export class PostgresClinicalRepository implements ClinicalRepository {
  public readonly storageBackend = 'postgres' as const;
  private readonly pool: PgPoolLike;
  private closed = false;

  constructor(options: PostgresClinicalRepositoryOptions) {
    if (options.pool) {
      this.pool = options.pool;
    } else if (options.connectionString && options.connectionString.trim()) {
      const connectionString = options.connectionString.trim();
      this.pool = new Pool({
        connectionString,
        max: options.poolConfig?.max ?? 10,
        idleTimeoutMillis: options.poolConfig?.idleTimeoutMillis ?? 30_000,
        connectionTimeoutMillis: options.poolConfig?.connectionTimeoutMillis ?? 5_000,
        ssl: resolveSslConfig(connectionString, options.ssl),
        ...options.poolConfig,
      }) as unknown as PgPoolLike;
    } else {
      throw new Error(
        'PostgresClinicalRepository requires either a configured DATABASE_URL connection string or a Pool instance.'
      );
    }

    this.pool.on?.('error', (err: Error) => {
      const code = (err as PgDatabaseError).code;
      if (options.onError) {
        options.onError({ code, message: 'PostgreSQL pool error' });
      } else {
        console.error('[postgres-pool]', { code: code || 'POOL_ERROR', message: err.message });
      }
    });
  }

  async verifyConnection(): Promise<void> {
    if (this.closed) {
      throw new Error('PostgreSQL connection pool has already been closed.');
    }
    const client = await this.pool.connect();
    try {
      await client.query(POSTGRES_QUERIES.ping);
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.closed = true;
    await this.pool.end();
  }

  async withTransaction<T>(fn: (client: PgClientLike) => Promise<T>): Promise<T> {
    if (this.closed) {
      throw new Error('PostgreSQL connection pool has already been closed.');
    }
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch {
        // Preserve original error without leaking rollback errors
      }
      return mapPgError(err);
    } finally {
      client.release();
    }
  }

  async revokeToken(tokenId: string, expiresAtIso: string): Promise<void> {
    await this.pool.query(POSTGRES_QUERIES.revokeToken, [tokenId, expiresAtIso]);
  }

  async isTokenRevoked(tokenId: string): Promise<boolean> {
    const res = await this.pool.query(POSTGRES_QUERIES.isTokenRevoked, [tokenId]);
    return res.rows.length > 0;
  }

  async findClinicById(clinicId: string): Promise<Clinic | null> {
    const res = await this.pool.query(POSTGRES_QUERIES.findClinicById, [clinicId]);
    return res.rows[0] ? mapClinicRow(res.rows[0]) : null;
  }

  async updateClinic(
    clinicId: string,
    patch: Partial<Pick<Clinic, 'name' | 'address' | 'prescriptionHeader'>>
  ): Promise<Clinic | null> {
    const hasAddress = patch.address !== undefined;
    const res = await this.pool.query(POSTGRES_QUERIES.updateClinic, [
      clinicId,
      patch.name ?? null,
      hasAddress,
      patch.address ?? null,
      patch.prescriptionHeader !== undefined ? JSON.stringify(patch.prescriptionHeader) : null,
    ]);
    return res.rows[0] ? mapClinicRow(res.rows[0]) : null;
  }

  async findUserByEmail(email: string): Promise<UserRecord | null> {
    const res = await this.pool.query(POSTGRES_QUERIES.findUserByEmail, [email.trim()]);
    return res.rows[0] ? mapUserRow(res.rows[0]) : null;
  }

  async findUserById(userId: string, clinicId?: string): Promise<UserRecord | null> {
    const res = clinicId
      ? await this.pool.query(POSTGRES_QUERIES.findUserByIdScoped, [userId, clinicId])
      : await this.pool.query(POSTGRES_QUERIES.findUserById, [userId]);
    return res.rows[0] ? mapUserRow(res.rows[0]) : null;
  }

  async listUsersByClinic(clinicId: string): Promise<UserRecord[]> {
    const res = await this.pool.query(POSTGRES_QUERIES.listUsersByClinic, [clinicId]);
    return res.rows.map(mapUserRow);
  }

  async createUser(user: UserRecord): Promise<UserRecord> {
    try {
      const res = await this.pool.query(POSTGRES_QUERIES.insertUser, [
        user.id,
        user.clinicId,
        user.email,
        user.passwordHash,
        user.role,
        user.fullName,
        user.credentials,
        user.isActive,
        user.createdAt,
        user.updatedAt,
      ]);
      return mapUserRow(res.rows[0]);
    } catch (err) {
      return mapPgError(err);
    }
  }

  async updateUser(
    userId: string,
    patch: Partial<Pick<UserRecord, 'role' | 'fullName' | 'credentials' | 'isActive'>>,
    clinicId?: string
  ): Promise<UserRecord | null> {
    const sets: string[] = [];
    const params: unknown[] = [userId];

    if (patch.role !== undefined) {
      params.push(patch.role);
      sets.push(`role = $${params.length}`);
    }
    if (patch.fullName !== undefined) {
      params.push(patch.fullName);
      sets.push(`full_name = $${params.length}`);
    }
    if (patch.credentials !== undefined) {
      params.push(patch.credentials);
      sets.push(`credentials = $${params.length}`);
    }
    if (patch.isActive !== undefined) {
      params.push(patch.isActive);
      sets.push(`is_active = $${params.length}`);
    }

    if (sets.length === 0) {
      return this.findUserById(userId, clinicId);
    }

    sets.push('updated_at = NOW()');
    let where = 'id = $1';
    if (clinicId) {
      params.push(clinicId);
      where += ` AND clinic_id = $${params.length}`;
    }

    const sql = `
      UPDATE users
      SET ${sets.join(', ')}
      WHERE ${where}
      RETURNING id, clinic_id, email, password_hash, role, full_name, credentials, is_active, created_at, updated_at
    `;
    const res = await this.pool.query(sql, params);
    return res.rows[0] ? mapUserRow(res.rows[0]) : null;
  }

  async listPatientsByClinic(clinicId: string, search?: string): Promise<PatientRecord[]> {
    const trimmed = (search || '').trim();
    if (!trimmed) {
      const res = await this.pool.query(POSTGRES_QUERIES.listPatientsByClinic, [clinicId]);
      return res.rows.map(mapPatientRow);
    }
    const likePattern = `%${escapeLikePattern(trimmed)}%`;
    const res = await this.pool.query(POSTGRES_QUERIES.listPatientsByClinicSearch, [
      clinicId,
      likePattern,
    ]);
    return res.rows.map(mapPatientRow);
  }

  async findPatientById(patientId: string, clinicId?: string): Promise<PatientRecord | null> {
    const res = clinicId
      ? await this.pool.query(POSTGRES_QUERIES.findPatientByIdScoped, [patientId, clinicId])
      : await this.pool.query(POSTGRES_QUERIES.findPatientById, [patientId]);
    return res.rows[0] ? mapPatientRow(res.rows[0]) : null;
  }

  async createPatient(patient: PatientRecord): Promise<PatientRecord> {
    try {
      const res = await this.pool.query(POSTGRES_QUERIES.insertPatient, [
        patient.id,
        patient.clinicId,
        patient.userId,
        patient.mrn,
        patient.fullName,
        patient.dobOrAge,
        patient.sex,
        patient.medicalHistory,
        patient.currentMedications,
        patient.knownAllergies,
        patient.createdAt,
        patient.updatedAt,
      ]);
      return mapPatientRow(res.rows[0]);
    } catch (err) {
      return mapPgError(err);
    }
  }

  async updatePatient(
    patientId: string,
    patch: Partial<
      Pick<
        PatientRecord,
        'fullName' | 'dobOrAge' | 'sex' | 'medicalHistory' | 'currentMedications' | 'knownAllergies'
      >
    >,
    clinicId?: string
  ): Promise<PatientRecord | null> {
    const sets: string[] = [];
    const params: unknown[] = [patientId];

    if (patch.fullName !== undefined) {
      params.push(patch.fullName);
      sets.push(`full_name = $${params.length}`);
    }
    if (patch.dobOrAge !== undefined) {
      params.push(patch.dobOrAge);
      sets.push(`dob_or_age = $${params.length}`);
    }
    if (patch.sex !== undefined) {
      params.push(patch.sex);
      sets.push(`sex = $${params.length}`);
    }
    if (patch.medicalHistory !== undefined) {
      params.push(patch.medicalHistory);
      sets.push(`medical_history = $${params.length}`);
    }
    if (patch.currentMedications !== undefined) {
      params.push(patch.currentMedications);
      sets.push(`current_medications = $${params.length}`);
    }
    if (patch.knownAllergies !== undefined) {
      params.push(patch.knownAllergies);
      sets.push(`known_allergies = $${params.length}`);
    }

    if (sets.length === 0) {
      return this.findPatientById(patientId, clinicId);
    }

    sets.push('updated_at = NOW()');
    let where = 'id = $1';
    if (clinicId) {
      params.push(clinicId);
      where += ` AND clinic_id = $${params.length}`;
    }

    const sql = `
      UPDATE patients
      SET ${sets.join(', ')}
      WHERE ${where}
      RETURNING id, clinic_id, user_id, mrn, full_name, dob_or_age, sex, medical_history, current_medications, known_allergies, created_at, updated_at
    `;
    const res = await this.pool.query(sql, params);
    return res.rows[0] ? mapPatientRow(res.rows[0]) : null;
  }

  async listEncountersByClinic(
    clinicId: string,
    filters?: { patientId?: string; status?: EncounterStatus }
  ): Promise<EncounterRecordV1[]> {
    const params: unknown[] = [clinicId];
    const clauses: string[] = ['clinic_id = $1'];

    if (filters?.patientId) {
      params.push(filters.patientId);
      clauses.push(`patient_id = $${params.length}`);
    }
    if (filters?.status) {
      params.push(filters.status);
      clauses.push(`status = $${params.length}`);
    }

    const sql = `
      SELECT id, clinic_id, patient_id, created_by, attending_doctor_id, encounter_type, status, current_version_id, created_at, updated_at
      FROM encounters
      WHERE ${clauses.join(' AND ')}
      ORDER BY created_at DESC
    `;
    const res = await this.pool.query(sql, params);
    return res.rows.map(mapEncounterRow);
  }

  async findEncounterById(encounterId: string, clinicId?: string): Promise<EncounterRecordV1 | null> {
    const res = clinicId
      ? await this.pool.query(POSTGRES_QUERIES.findEncounterByIdScoped, [encounterId, clinicId])
      : await this.pool.query(POSTGRES_QUERIES.findEncounterById, [encounterId]);
    return res.rows[0] ? mapEncounterRow(res.rows[0]) : null;
  }

  async createEncounter(encounter: EncounterRecordV1): Promise<EncounterRecordV1> {
    return this.withTransaction(async (client) => {
      const patRes = await client.query<{ clinic_id: string }>(
        POSTGRES_QUERIES.lockPatientForEncounter,
        [encounter.patientId]
      );
      if (patRes.rows.length === 0) {
        throw new HttpError(404, 'PATIENT_NOT_FOUND', 'Patient not found.');
      }
      if (String(patRes.rows[0].clinic_id) !== encounter.clinicId) {
        throw new HttpError(403, 'CROSS_CLINIC_FORBIDDEN', 'Patient belongs to a different clinic.');
      }

      const res = await client.query(POSTGRES_QUERIES.insertEncounter, [
        encounter.id,
        encounter.clinicId,
        encounter.patientId,
        encounter.createdBy,
        encounter.attendingDoctorId,
        encounter.encounterType,
        encounter.status,
        encounter.currentVersionId,
        encounter.createdAt,
        encounter.updatedAt,
      ]);
      return mapEncounterRow(res.rows[0]);
    });
  }

  async updateEncounter(
    encounterId: string,
    patch: Partial<Pick<EncounterRecordV1, 'status' | 'currentVersionId' | 'attendingDoctorId'>>,
    clinicId?: string
  ): Promise<EncounterRecordV1 | null> {
    const sets: string[] = [];
    const params: unknown[] = [encounterId];

    if (patch.status !== undefined) {
      params.push(patch.status);
      sets.push(`status = $${params.length}`);
    }
    if (patch.currentVersionId !== undefined) {
      params.push(patch.currentVersionId);
      sets.push(`current_version_id = $${params.length}`);
    }
    if (patch.attendingDoctorId !== undefined) {
      params.push(patch.attendingDoctorId);
      sets.push(`attending_doctor_id = $${params.length}`);
    }

    if (sets.length === 0) {
      return this.findEncounterById(encounterId, clinicId);
    }

    sets.push('updated_at = NOW()');
    let where = 'id = $1';
    if (clinicId) {
      params.push(clinicId);
      where += ` AND clinic_id = $${params.length}`;
    }

    const sql = `
      UPDATE encounters
      SET ${sets.join(', ')}
      WHERE ${where}
      RETURNING id, clinic_id, patient_id, created_by, attending_doctor_id, encounter_type, status, current_version_id, created_at, updated_at
    `;
    const res = await this.pool.query(sql, params);
    return res.rows[0] ? mapEncounterRow(res.rows[0]) : null;
  }

  async createAudioAsset(asset: AudioAssetRecord): Promise<AudioAssetRecord> {
    try {
      const res = await this.pool.query(POSTGRES_QUERIES.insertAudioAsset, [
        asset.id,
        asset.encounterId,
        asset.storageKey,
        asset.mimeType,
        asset.sizeBytes,
        asset.durationSeconds,
        asset.sha256,
        asset.createdAt,
      ]);
      return mapAudioAssetRow(res.rows[0]);
    } catch (err) {
      return mapPgError(err);
    }
  }

  async findAudioAssetById(assetId: string, clinicId?: string): Promise<AudioAssetRecord | null> {
    const res = await this.pool.query(POSTGRES_QUERIES.findAudioAssetById, [assetId, clinicId ?? null]);
    return res.rows[0] ? mapAudioAssetRow(res.rows[0]) : null;
  }

  async listAudioAssetsByEncounter(encounterId: string, clinicId?: string): Promise<AudioAssetRecord[]> {
    const res = await this.pool.query(POSTGRES_QUERIES.listAudioAssetsByEncounter, [
      encounterId,
      clinicId ?? null,
    ]);
    return res.rows.map(mapAudioAssetRow);
  }

  async createTranscript(transcript: TranscriptRecord): Promise<TranscriptRecord> {
    try {
      const res = await this.pool.query(POSTGRES_QUERIES.insertTranscript, [
        transcript.id,
        transcript.encounterId,
        transcript.audioAssetId,
        transcript.versionNumber,
        transcript.sourceType,
        transcript.languageCode,
        transcript.rawText,
        transcript.normalizedText,
        transcript.createdAt,
      ]);
      return mapTranscriptRow(res.rows[0]);
    } catch (err) {
      return mapPgError(err);
    }
  }

  async findTranscriptById(transcriptId: string, clinicId?: string): Promise<TranscriptRecord | null> {
    const res = await this.pool.query(POSTGRES_QUERIES.findTranscriptById, [
      transcriptId,
      clinicId ?? null,
    ]);
    return res.rows[0] ? mapTranscriptRow(res.rows[0]) : null;
  }

  async listTranscriptsByEncounter(encounterId: string, clinicId?: string): Promise<TranscriptRecord[]> {
    const res = await this.pool.query(POSTGRES_QUERIES.listTranscriptsByEncounter, [
      encounterId,
      clinicId ?? null,
    ]);
    return res.rows.map(mapTranscriptRow);
  }

  async listVersionsByEncounter(encounterId: string, clinicId?: string): Promise<SoapNoteVersionRecord[]> {
    const res = await this.pool.query(POSTGRES_QUERIES.listVersionsByEncounter, [
      encounterId,
      clinicId ?? null,
    ]);
    return res.rows.map(mapNoteVersionRow);
  }

  async findVersionById(versionId: string, clinicId?: string): Promise<SoapNoteVersionRecord | null> {
    const res = await this.pool.query(POSTGRES_QUERIES.findVersionById, [
      versionId,
      clinicId ?? null,
    ]);
    return res.rows[0] ? mapNoteVersionRow(res.rows[0]) : null;
  }

  async createNoteVersion(version: SoapNoteVersionRecord): Promise<SoapNoteVersionRecord> {
    return this.withTransaction(async (client) => {
      const lockRes = await client.query<{ id: string }>(POSTGRES_QUERIES.lockEncounterForUpdate, [
        version.encounterId,
      ]);
      if (lockRes.rows.length === 0) {
        throw new HttpError(404, 'ENCOUNTER_NOT_FOUND', 'Encounter not found.');
      }

      const res = await client.query(POSTGRES_QUERIES.insertNoteVersion, [
        version.id,
        version.encounterId,
        version.transcriptId,
        version.versionNumber,
        version.status,
        JSON.stringify(version.soapPayload),
        version.documentationConfidence ? JSON.stringify(version.documentationConfidence) : null,
        version.contentSha256,
        version.approvedBy,
        version.approvedAt,
        version.rejectedBy,
        version.rejectedAt,
        version.rejectionReason,
        version.parentVersionId,
        version.provenance,
        version.createdBy,
        version.createdAt,
      ]);
      return mapNoteVersionRow(res.rows[0]);
    });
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
    >,
    clinicId?: string
  ): Promise<SoapNoteVersionRecord> {
    return this.withTransaction(async (client) => {
      const locked = await client.query(POSTGRES_QUERIES.lockVersionForUpdate, [
        versionId,
        clinicId ?? null,
      ]);
      if (locked.rows.length === 0) {
        throw new HttpError(404, 'VERSION_NOT_FOUND', 'Note version not found.');
      }

      const current = mapNoteVersionRow(locked.rows[0]);
      if (current.status === 'approved') {
        throw new ImmutableNoteVersionError();
      }

      const sets: string[] = [];
      const params: unknown[] = [versionId];

      if (patch.status !== undefined) {
        params.push(patch.status);
        sets.push(`status = $${params.length}`);
      }
      if (patch.soapPayload !== undefined) {
        params.push(JSON.stringify(patch.soapPayload));
        sets.push(`soap_payload = $${params.length}::jsonb`);
      }
      if (patch.documentationConfidence !== undefined) {
        params.push(
          patch.documentationConfidence ? JSON.stringify(patch.documentationConfidence) : null
        );
        sets.push(`documentation_confidence = $${params.length}::jsonb`);
      }
      if (patch.contentSha256 !== undefined) {
        params.push(patch.contentSha256);
        sets.push(`content_sha256 = $${params.length}`);
      }
      if (patch.approvedBy !== undefined) {
        params.push(patch.approvedBy);
        sets.push(`approved_by = $${params.length}`);
      }
      if (patch.approvedAt !== undefined) {
        params.push(patch.approvedAt);
        sets.push(`approved_at = $${params.length}::timestamptz`);
      }
      if (patch.rejectedBy !== undefined) {
        params.push(patch.rejectedBy);
        sets.push(`rejected_by = $${params.length}`);
      }
      if (patch.rejectedAt !== undefined) {
        params.push(patch.rejectedAt);
        sets.push(`rejected_at = $${params.length}::timestamptz`);
      }
      if (patch.rejectionReason !== undefined) {
        params.push(patch.rejectionReason);
        sets.push(`rejection_reason = $${params.length}`);
      }
      if (patch.provenance !== undefined) {
        params.push(patch.provenance);
        sets.push(`provenance = $${params.length}`);
      }

      if (sets.length === 0) {
        return current;
      }

      const sql = `
        UPDATE soap_note_versions
        SET ${sets.join(', ')}
        WHERE id = $1 AND status <> 'approved'
        RETURNING id, encounter_id, transcript_id, version_number, status, soap_payload,
                  documentation_confidence, content_sha256, approved_by, approved_at,
                  rejected_by, rejected_at, rejection_reason, parent_version_id,
                  provenance, created_by, created_at
      `;
      const res = await client.query(sql, params);
      if (res.rows.length === 0) {
        throw new ImmutableNoteVersionError();
      }
      return mapNoteVersionRow(res.rows[0]);
    });
  }

  /**
   * Executes clinician approval of a note version, updates the parent encounter,
   * and writes an append-only audit log inside a single atomic transaction.
   */
  async approveNoteVersionAtomic(input: {
    encounterId: string;
    clinicId: string;
    versionId: string;
    approvedBy: string;
    actorRole: UserRole;
    contentSha256: string;
    requestId?: string | null;
  }): Promise<{ version: SoapNoteVersionRecord; encounter: EncounterRecordV1 }> {
    return this.withTransaction(async (client) => {
      const encLock = await client.query<{ id: string; clinic_id: string }>(
        POSTGRES_QUERIES.lockEncounterForUpdate,
        [input.encounterId]
      );
      if (encLock.rows.length === 0 || String(encLock.rows[0].clinic_id) !== input.clinicId) {
        throw new HttpError(404, 'ENCOUNTER_NOT_FOUND', 'Encounter not found.');
      }

      const verLock = await client.query(POSTGRES_QUERIES.lockVersionForUpdate, [
        input.versionId,
        input.clinicId,
      ]);
      if (verLock.rows.length === 0) {
        throw new HttpError(404, 'VERSION_NOT_FOUND', 'Note version not found.');
      }
      const existing = mapNoteVersionRow(verLock.rows[0]);
      if (existing.encounterId !== input.encounterId) {
        throw new HttpError(404, 'VERSION_NOT_FOUND', 'Note version not found.');
      }
      if (existing.status === 'approved') {
        throw new ImmutableNoteVersionError();
      }

      const approvedRes = await client.query(POSTGRES_QUERIES.approveNoteVersion, [
        input.versionId,
        input.contentSha256,
        input.approvedBy,
      ]);
      if (approvedRes.rows.length === 0) {
        throw new ImmutableNoteVersionError();
      }

      const encUpdate = await client.query(
        `
          UPDATE encounters
          SET status = 'approved', current_version_id = $2, updated_at = NOW()
          WHERE id = $1 AND clinic_id = $3
          RETURNING id, clinic_id, patient_id, created_by, attending_doctor_id, encounter_type, status, current_version_id, created_at, updated_at
        `,
        [input.encounterId, input.versionId, input.clinicId]
      );

      await client.query(POSTGRES_QUERIES.appendAuditLog, [
        `aud_${crypto.randomUUID()}`,
        input.clinicId,
        input.approvedBy,
        input.actorRole,
        'soap.approve',
        'soap_note_version',
        input.versionId,
        JSON.stringify({ contentSha256: input.contentSha256 }),
        null,
        input.requestId ?? null,
        new Date().toISOString(),
      ]);

      return {
        version: mapNoteVersionRow(approvedRes.rows[0]),
        encounter: mapEncounterRow(encUpdate.rows[0]),
      };
    });
  }

  async replaceEvidenceSpans(versionId: string, spans: ClinicalEvidenceSpanRecord[]): Promise<void> {
    await this.withTransaction(async (client) => {
      await client.query(POSTGRES_QUERIES.deleteEvidenceSpansByVersion, [versionId]);
      for (const s of spans) {
        await client.query(POSTGRES_QUERIES.insertEvidenceSpan, [
          s.id,
          versionId,
          s.transcriptId,
          s.section,
          s.claimPath,
          s.claimText,
          s.sourceQuote,
          s.startOffset,
          s.endOffset,
          s.verificationStatus,
          s.epistemicStatus,
          s.temporality,
          s.provenance,
          s.createdAt,
        ]);
      }
    });
  }

  async listEvidenceSpans(versionId: string, clinicId?: string): Promise<ClinicalEvidenceSpanRecord[]> {
    const res = await this.pool.query(POSTGRES_QUERIES.listEvidenceSpans, [
      versionId,
      clinicId ?? null,
    ]);
    return res.rows.map(mapEvidenceSpanRow);
  }

  async replaceSafetyAlerts(versionId: string, alerts: SafetyAlertRecord[]): Promise<void> {
    await this.withTransaction(async (client) => {
      await client.query(POSTGRES_QUERIES.deleteSafetyAlertsByVersion, [versionId]);
      for (const a of alerts) {
        await client.query(POSTGRES_QUERIES.insertSafetyAlert, [
          a.id,
          versionId,
          a.alertType,
          a.severity,
          a.message,
          a.acknowledged,
          a.acknowledgedBy,
          a.acknowledgedAt,
          a.createdAt,
        ]);
      }
    });
  }

  async listSafetyAlerts(versionId: string, clinicId?: string): Promise<SafetyAlertRecord[]> {
    const res = await this.pool.query(POSTGRES_QUERIES.listSafetyAlerts, [
      versionId,
      clinicId ?? null,
    ]);
    return res.rows.map(mapSafetyAlertRow);
  }

  async replaceBillingSuggestions(versionId: string, items: BillingSuggestionRecord[]): Promise<void> {
    await this.withTransaction(async (client) => {
      await client.query(POSTGRES_QUERIES.deleteBillingByVersion, [versionId]);
      for (const item of items) {
        await client.query(POSTGRES_QUERIES.insertBillingSuggestion, [
          item.id,
          versionId,
          item.codeType,
          item.code,
          item.description,
          item.confidence,
          item.rationale,
          item.isConfirmedByDoctor,
          item.label,
          item.createdAt,
        ]);
      }
    });
  }

  async listBillingSuggestions(versionId: string, clinicId?: string): Promise<BillingSuggestionRecord[]> {
    const res = await this.pool.query(POSTGRES_QUERIES.listBillingSuggestions, [
      versionId,
      clinicId ?? null,
    ]);
    return res.rows.map(mapBillingSuggestionRow);
  }

  async createModelRun(run: ModelRunRecord): Promise<ModelRunRecord> {
    try {
      const res = await this.pool.query(POSTGRES_QUERIES.insertModelRun, [
        run.id,
        run.encounterId,
        run.stage,
        run.adapterName,
        run.modelId,
        run.checkpointVersion,
        run.promptVersion,
        run.latencyMs,
        run.status,
        run.createdAt,
      ]);
      return mapModelRunRow(res.rows[0]);
    } catch (err) {
      return mapPgError(err);
    }
  }

  async listModelRunsByEncounter(encounterId: string, clinicId?: string): Promise<ModelRunRecord[]> {
    const res = await this.pool.query(POSTGRES_QUERIES.listModelRunsByEncounter, [
      encounterId,
      clinicId ?? null,
    ]);
    return res.rows.map(mapModelRunRow);
  }

  async appendAuditLog(entry: AuditLogRecord): Promise<AuditLogRecord> {
    try {
      const res = await this.pool.query(POSTGRES_QUERIES.appendAuditLog, [
        entry.id,
        entry.clinicId,
        entry.actorUserId,
        entry.actorRole,
        entry.action,
        entry.resourceType,
        entry.resourceId,
        JSON.stringify(entry.metadata || {}),
        entry.ipHash,
        entry.requestId,
        entry.createdAt,
      ]);
      return mapAuditLogRow(res.rows[0]);
    } catch (err) {
      return mapPgError(err);
    }
  }

  async listAuditLogsByClinic(clinicId: string, limit = 100): Promise<AuditLogRecord[]> {
    const boundedLimit = Math.max(1, Math.min(limit, 500));
    const res = await this.pool.query(POSTGRES_QUERIES.listAuditLogsByClinic, [
      clinicId,
      boundedLimit,
    ]);
    return res.rows.map(mapAuditLogRow);
  }
}
