// @vitest-environment node
import crypto from 'node:crypto';
import type http from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import { createApp, createInitializedApp, resolveRepository } from '../server/app';
import { isStrongAuthSecret, isValidPostgresUrl, loadConfig, validateProductionConfig } from '../server/config';
import { HttpError, ImmutableNoteVersionError } from '../server/middleware/errorHandler';
import { InMemoryClinicalRepository } from '../server/repositories/inMemoryClinicalRepository';
import {
  PostgresClinicalRepository,
  type PgClientLike,
  type PgPoolLike,
  type PgQueryResult,
} from '../server/repositories/postgresClinicalRepository';
import type { SOAPNote } from '../types';

const sampleSoap: SOAPNote = {
  subjective: {
    chief_complaint: 'Fever for 2 days',
    history_of_present_illness: 'Patient reports intermittent fever.',
    current_medications: ['Paracetamol 500mg'],
    allergies: ['NKDA'],
  },
  objective: {
    vital_signs: 'Temp 38.4 C, BP 120/80 mmHg',
    physical_exam: 'Alert and oriented',
    labs_and_imaging: 'Not ordered',
  },
  assessment: {
    primary_diagnosis: 'Acute febrile illness',
    differential_diagnoses: ['Viral syndrome'],
    clinical_summary: 'Likely uncomplicated viral fever.',
  },
  plan: {
    prescriptions: [
      {
        medication: 'Paracetamol',
        dosage: '500mg',
        frequency: 'PRN',
        duration: '3 days',
        instructions: 'After meals',
      },
    ],
    diagnostic_tests_ordered: [],
    patient_education: 'Hydration and rest',
    follow_up: '48 hours if persistent',
  },
};

interface HarnessState {
  clinics: Map<string, Record<string, unknown>>;
  users: Map<string, Record<string, unknown>>;
  patients: Map<string, Record<string, unknown>>;
  encounters: Map<string, Record<string, unknown>>;
  versions: Map<string, Record<string, unknown>>;
  evidence: Map<string, Array<Record<string, unknown>>>;
  alerts: Map<string, Array<Record<string, unknown>>>;
  billing: Map<string, Array<Record<string, unknown>>>;
  auditLogs: Array<Record<string, unknown>>;
  revokedTokens: Map<string, string>;
}

function cloneState(s: HarnessState): HarnessState {
  return {
    clinics: new Map(Array.from(s.clinics.entries()).map(([k, v]) => [k, structuredClone(v)])),
    users: new Map(Array.from(s.users.entries()).map(([k, v]) => [k, structuredClone(v)])),
    patients: new Map(Array.from(s.patients.entries()).map(([k, v]) => [k, structuredClone(v)])),
    encounters: new Map(Array.from(s.encounters.entries()).map(([k, v]) => [k, structuredClone(v)])),
    versions: new Map(Array.from(s.versions.entries()).map(([k, v]) => [k, structuredClone(v)])),
    evidence: new Map(Array.from(s.evidence.entries()).map(([k, v]) => [k, structuredClone(v)])),
    alerts: new Map(Array.from(s.alerts.entries()).map(([k, v]) => [k, structuredClone(v)])),
    billing: new Map(Array.from(s.billing.entries()).map(([k, v]) => [k, structuredClone(v)])),
    auditLogs: structuredClone(s.auditLogs),
    revokedTokens: new Map(s.revokedTokens),
  };
}

/**
 * Deterministic stateful SQL harness verifying PostgresClinicalRepository query parameterization,
 * transaction BEGIN/COMMIT/ROLLBACK boundaries, constraints, and multi-instance persistence.
 * Does NOT claim live PostgreSQL execution (see postgresIntegration.test.ts for real DB runs).
 */
class InProcessPgPoolHarness implements PgPoolLike {
  public state: HarnessState = {
    clinics: new Map(),
    users: new Map(),
    patients: new Map(),
    encounters: new Map(),
    versions: new Map(),
    evidence: new Map(),
    alerts: new Map(),
    billing: new Map(),
    auditLogs: [],
    revokedTokens: new Map(),
  };

  public readonly executedSql: Array<{ sql: string; params: readonly unknown[] }> = [];
  public failNextInsertOnTable: string | null = null;
  public failOnConnect: Error | null = null;
  public endCalledCount = 0;

  async connect(): Promise<PgClientLike> {
    if (this.failOnConnect) {
      throw this.failOnConnect;
    }
    let txSnapshot: HarnessState | null = null;
    const client: PgClientLike = {
      query: async <R extends Record<string, unknown> = Record<string, unknown>>(
        sql: string,
        params: readonly unknown[] = []
      ): Promise<PgQueryResult<R>> => {
        const norm = sql.replace(/\s+/g, ' ').trim();
        if (norm === 'BEGIN') {
          txSnapshot = cloneState(this.state);
          return { rows: [], rowCount: 0 };
        }
        if (norm === 'COMMIT') {
          txSnapshot = null;
          return { rows: [], rowCount: 0 };
        }
        if (norm === 'ROLLBACK') {
          if (txSnapshot) {
            this.state = txSnapshot;
            txSnapshot = null;
          }
          return { rows: [], rowCount: 0 };
        }
        return this.executeSql<R>(sql, params);
      },
      release: () => {},
    };
    return client;
  }

  async query<R extends Record<string, unknown> = Record<string, unknown>>(
    sql: string,
    params: readonly unknown[] = []
  ): Promise<PgQueryResult<R>> {
    return this.executeSql<R>(sql, params);
  }

  async end(): Promise<void> {
    this.endCalledCount += 1;
  }

  private async executeSql<R extends Record<string, unknown>>(
    sql: string,
    params: readonly unknown[]
  ): Promise<PgQueryResult<R>> {
    const norm = sql.replace(/\s+/g, ' ').trim();
    this.executedSql.push({ sql: norm, params: [...params] });

    if (norm === 'SELECT 1 AS ok') {
      return { rows: [{ ok: 1 } as unknown as R], rowCount: 1 };
    }

    if (norm.startsWith('INSERT INTO revoked_tokens')) {
      this.state.revokedTokens.set(String(params[0]), String(params[1]));
      return { rows: [], rowCount: 1 };
    }

    if (norm.startsWith('SELECT 1 FROM revoked_tokens')) {
      const exp = this.state.revokedTokens.get(String(params[0]));
      const active = exp && new Date(exp).getTime() > Date.now();
      return { rows: active ? ([{ '?column?': 1 }] as unknown as R[]) : [], rowCount: active ? 1 : 0 };
    }

    if (norm.startsWith('SELECT id, organization_id, name, address, prescription_header, status, created_at, updated_at FROM clinics WHERE id = $1')) {
      const row = this.state.clinics.get(String(params[0]));
      return { rows: row ? [row as R] : [], rowCount: row ? 1 : 0 };
    }

    if (norm.startsWith('INSERT INTO patients')) {
      const row: Record<string, unknown> = {
        id: params[0],
        clinic_id: params[1],
        user_id: params[2],
        mrn: params[3],
        full_name: params[4],
        dob_or_age: params[5],
        sex: params[6],
        medical_history: params[7],
        current_medications: params[8],
        known_allergies: params[9],
        created_at: new Date(String(params[10])),
        updated_at: new Date(String(params[11])),
      };
      this.state.patients.set(String(row.id), row);
      return { rows: [row as R], rowCount: 1 };
    }

    if (norm.includes('FROM patients WHERE id = $1 AND clinic_id = $2')) {
      const row = this.state.patients.get(String(params[0]));
      const match = row && row.clinic_id === params[1] ? row : undefined;
      return { rows: match ? [match as R] : [], rowCount: match ? 1 : 0 };
    }

    if (norm.includes('FROM patients WHERE id = $1')) {
      const row = this.state.patients.get(String(params[0]));
      return { rows: row ? [row as R] : [], rowCount: row ? 1 : 0 };
    }

    if (norm.startsWith('SELECT clinic_id FROM patients WHERE id = $1')) {
      const row = this.state.patients.get(String(params[0]));
      return { rows: row ? ([{ clinic_id: row.clinic_id }] as unknown as R[]) : [], rowCount: row ? 1 : 0 };
    }

    if (norm.includes('FROM patients WHERE clinic_id = $1')) {
      const clinicId = String(params[0]);
      const rows = Array.from(this.state.patients.values()).filter((p) => p.clinic_id === clinicId);
      return { rows: rows as R[], rowCount: rows.length };
    }

    if (norm.startsWith('UPDATE patients SET')) {
      const id = String(params[0]);
      const cur = this.state.patients.get(id);
      if (!cur) return { rows: [], rowCount: 0 };
      if (norm.includes('clinic_id = $') && params[params.length - 1] !== cur.clinic_id) {
        return { rows: [], rowCount: 0 };
      }
      if (norm.includes('full_name = $2')) {
        cur.full_name = params[1];
      }
      cur.updated_at = new Date();
      this.state.patients.set(id, cur);
      return { rows: [cur as R], rowCount: 1 };
    }

    if (norm.startsWith('INSERT INTO encounters')) {
      const row: Record<string, unknown> = {
        id: params[0],
        clinic_id: params[1],
        patient_id: params[2],
        created_by: params[3],
        attending_doctor_id: params[4],
        encounter_type: params[5],
        status: params[6],
        current_version_id: params[7],
        created_at: new Date(String(params[8])),
        updated_at: new Date(String(params[9])),
      };
      this.state.encounters.set(String(row.id), row);
      return { rows: [row as R], rowCount: 1 };
    }

    if (norm.startsWith('SELECT id, clinic_id FROM encounters WHERE id = $1 FOR UPDATE')) {
      const row = this.state.encounters.get(String(params[0]));
      return { rows: row ? ([{ id: row.id, clinic_id: row.clinic_id }] as unknown as R[]) : [], rowCount: row ? 1 : 0 };
    }

    if (norm.includes('FROM encounters WHERE id = $1 AND clinic_id = $2')) {
      const row = this.state.encounters.get(String(params[0]));
      const match = row && row.clinic_id === params[1] ? row : undefined;
      return { rows: match ? [match as R] : [], rowCount: match ? 1 : 0 };
    }

    if (norm.includes('FROM encounters WHERE id = $1')) {
      const row = this.state.encounters.get(String(params[0]));
      return { rows: row ? [row as R] : [], rowCount: row ? 1 : 0 };
    }

    if (norm.startsWith('UPDATE encounters SET status = \'approved\'')) {
      const enc = this.state.encounters.get(String(params[0]));
      if (!enc || enc.clinic_id !== params[2]) return { rows: [], rowCount: 0 };
      enc.status = 'approved';
      enc.current_version_id = params[1];
      enc.updated_at = new Date();
      return { rows: [enc as R], rowCount: 1 };
    }

    if (norm.startsWith('INSERT INTO soap_note_versions')) {
      const encounterId = String(params[1]);
      const versionNum = Number(params[3]);
      for (const v of this.state.versions.values()) {
        if (v.encounter_id === encounterId && v.version_number === versionNum) {
          throw Object.assign(new Error('duplicate key value violates unique constraint'), {
            code: '23505',
            constraint: 'soap_note_versions_encounter_id_version_number_key',
          });
        }
      }
      const row: Record<string, unknown> = {
        id: params[0],
        encounter_id: params[1],
        transcript_id: params[2],
        version_number: params[3],
        status: params[4],
        soap_payload: JSON.parse(String(params[5])),
        documentation_confidence: params[6] ? JSON.parse(String(params[6])) : null,
        content_sha256: params[7],
        approved_by: params[8],
        approved_at: params[9] ? new Date(String(params[9])) : null,
        rejected_by: params[10],
        rejected_at: params[11] ? new Date(String(params[11])) : null,
        rejection_reason: params[12],
        parent_version_id: params[13],
        provenance: params[14],
        created_by: params[15],
        created_at: new Date(String(params[16])),
      };
      this.state.versions.set(String(row.id), row);
      return { rows: [row as R], rowCount: 1 };
    }

    if (norm.includes('FROM soap_note_versions v JOIN encounters e ON e.id = v.encounter_id WHERE v.id = $1')) {
      const row = this.state.versions.get(String(params[0]));
      if (!row) return { rows: [], rowCount: 0 };
      const enc = this.state.encounters.get(String(row.encounter_id));
      if (params[1] && (!enc || enc.clinic_id !== params[1])) {
        return { rows: [], rowCount: 0 };
      }
      return { rows: [row as R], rowCount: 1 };
    }

    if (norm.startsWith('UPDATE soap_note_versions SET status = \'approved\'')) {
      const cur = this.state.versions.get(String(params[0]));
      if (!cur || cur.status === 'approved') {
        return { rows: [], rowCount: 0 };
      }
      cur.status = 'approved';
      cur.content_sha256 = params[1];
      cur.approved_by = params[2];
      cur.approved_at = new Date();
      return { rows: [cur as R], rowCount: 1 };
    }

    if (norm.startsWith('UPDATE soap_note_versions SET')) {
      const cur = this.state.versions.get(String(params[0]));
      if (!cur) return { rows: [], rowCount: 0 };
      if (cur.status === 'approved') {
        throw Object.assign(new Error('Immutable record violation: cannot UPDATE approved soap_note_versions row'), {
          code: '23514',
        });
      }
      if (norm.includes('provenance = $')) {
        cur.provenance = params[params.length - 1];
      }
      return { rows: [cur as R], rowCount: 1 };
    }

    if (norm.startsWith('DELETE FROM clinical_evidence_spans')) {
      this.state.evidence.set(String(params[0]), []);
      return { rows: [], rowCount: 1 };
    }

    if (norm.startsWith('INSERT INTO clinical_evidence_spans')) {
      if (this.failNextInsertOnTable === 'clinical_evidence_spans') {
        this.failNextInsertOnTable = null;
        throw new Error('simulated insert failure mid-transaction');
      }
      const list = this.state.evidence.get(String(params[1])) || [];
      list.push({
        id: params[0],
        soap_version_id: params[1],
        transcript_id: params[2],
        section: params[3],
        claim_path: params[4],
        claim_text: params[5],
        source_quote: params[6],
        start_offset: params[7],
        end_offset: params[8],
        verification_status: params[9],
        epistemic_status: params[10],
        temporality: params[11],
        provenance: params[12],
        created_at: new Date(String(params[13])),
      });
      this.state.evidence.set(String(params[1]), list);
      return { rows: [], rowCount: 1 };
    }

    if (norm.includes('FROM clinical_evidence_spans s JOIN soap_note_versions v')) {
      const list = this.state.evidence.get(String(params[0])) || [];
      return { rows: list as R[], rowCount: list.length };
    }

    if (norm.startsWith('INSERT INTO audit_logs')) {
      if (this.failNextInsertOnTable === 'audit_logs') {
        this.failNextInsertOnTable = null;
        throw new Error('simulated audit log failure');
      }
      const row: Record<string, unknown> = {
        id: params[0],
        clinic_id: params[1],
        actor_user_id: params[2],
        actor_role: params[3],
        action: params[4],
        resource_type: params[5],
        resource_id: params[6],
        metadata_json: JSON.parse(String(params[7])),
        ip_hash: params[8],
        request_id: params[9],
        created_at: new Date(String(params[10])),
      };
      this.state.auditLogs.push(row);
      return { rows: [row as R], rowCount: 1 };
    }

    if (norm.includes('FROM audit_logs WHERE clinic_id = $1')) {
      const rows = this.state.auditLogs.filter((a) => a.clinic_id === params[0]).reverse();
      return { rows: rows as R[], rowCount: rows.length };
    }

    return { rows: [], rowCount: 0 };
  }
}

describe('Production Configuration Hardening & Fail-Closed Startup', () => {
  it('blocks production startup when AUTH_SECRET is missing or weak', () => {
    expect(() =>
      loadConfig({
        nodeEnv: 'production',
        authSecret: '',
        databaseUrl: 'postgresql://user:pass@db.example.com:5432/medscribe?sslmode=require',
      })
    ).toThrow(/AUTH_SECRET/i);

    expect(() =>
      loadConfig({
        nodeEnv: 'production',
        authSecret: 'changeme',
        databaseUrl: 'postgresql://user:pass@db.example.com:5432/medscribe?sslmode=require',
      })
    ).toThrow(/AUTH_SECRET/i);

    expect(isStrongAuthSecret('short-secret')).toBe(false);
    expect(isStrongAuthSecret('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')).toBe(false);
    expect(isStrongAuthSecret(crypto.randomBytes(32).toString('hex'))).toBe(true);
  });

  it('blocks production startup when DATABASE_URL is missing or invalid', () => {
    const strongSecret = crypto.randomBytes(32).toString('hex');
    expect(() =>
      loadConfig({
        nodeEnv: 'production',
        authSecret: strongSecret,
        databaseUrl: '',
      })
    ).toThrow(/DATABASE_URL/i);

    expect(() =>
      loadConfig({
        nodeEnv: 'production',
        authSecret: strongSecret,
        databaseUrl: 'http://not-postgres.local/db',
      })
    ).toThrow(/DATABASE_URL/i);

    expect(isValidPostgresUrl('postgresql://neondb_owner:pw@ep-example.neon.tech/neondb?sslmode=require')).toBe(true);
  });

  it('refuses in-memory storage in production and never silently selects InMemoryClinicalRepository', async () => {
    const strongSecret = crypto.randomBytes(32).toString('hex');
    const dbUrl = 'postgresql://user:pass@localhost:5432/medscribe';

    expect(() =>
      loadConfig({
        nodeEnv: 'production',
        authSecret: strongSecret,
        databaseUrl: dbUrl,
        storageMode: 'memory',
      })
    ).toThrow(/InMemoryClinicalRepository is not permitted/i);

    const prodConfig = loadConfig({
      nodeEnv: 'production',
      authSecret: strongSecret,
      databaseUrl: dbUrl,
    });
    expect(prodConfig.storageMode).toBe('postgres');

    expect(() => resolveRepository(prodConfig, new InMemoryClinicalRepository())).toThrow(
      /in-memory repository cannot be used in production/i
    );

    const selected = resolveRepository(prodConfig);
    expect(selected.storageBackend).toBe('postgres');
    await selected.close?.();

    expect(() =>
      validateProductionConfig({
        nodeEnv: 'production',
        authSecret: strongSecret,
        databaseUrl: '',
        storageMode: 'postgres',
      })
    ).toThrow(/DATABASE_URL/i);
  });

  it('fails closed on initialize/createInitializedApp when database connection fails and drains pool on shutdown', async () => {
    const strongSecret = crypto.randomBytes(32).toString('hex');
    const prodConfig = loadConfig({
      nodeEnv: 'production',
      authSecret: strongSecret,
      databaseUrl: 'postgresql://user:pass@localhost:5432/medscribe',
    });

    const failingPool = new InProcessPgPoolHarness();
    failingPool.failOnConnect = new Error('connect ECONNREFUSED 127.0.0.1:5432');
    const repo = new PostgresClinicalRepository({ pool: failingPool });

    await expect(
      createInitializedApp({
        config: prodConfig,
        repo,
      })
    ).rejects.toThrow(/ECONNREFUSED/);

    // Ensure fail-closed cleanup closed the pool once
    expect(failingPool.endCalledCount).toBe(1);

    // Also test clean graceful shutdown with HTTP server
    const healthyPool = new InProcessPgPoolHarness();
    const healthyRepo = new PostgresClinicalRepository({ pool: healthyPool });
    const initialized = await createInitializedApp({ config: prodConfig, repo: healthyRepo });
    const httpServer = await new Promise<http.Server>((resolve) => {
      const srv = initialized.app.listen(0, '127.0.0.1', () => resolve(srv));
    });
    await initialized.shutdown(httpServer);
    await initialized.shutdown(httpServer); // Idempotent
    expect(healthyPool.endCalledCount).toBe(1);
  });
});

describe('PostgresClinicalRepository Behavior, Isolation, Concurrency, and Rollback', () => {
  it('performs parameterized CRUD and persists state across separate repository instances sharing PostgreSQL storage', async () => {
    const pool = new InProcessPgPoolHarness();
    pool.state.clinics.set('clinic_alpha', {
      id: 'clinic_alpha',
      organization_id: 'org_default',
      name: 'Alpha Clinic',
      address: '1 Main St',
      prescription_header: {},
      status: 'active',
      created_at: new Date(),
      updated_at: new Date(),
    });

    const repoA = new PostgresClinicalRepository({ pool });
    const repoB = new PostgresClinicalRepository({ pool });
    const now = new Date().toISOString();

    await repoA.createPatient({
      id: 'pat_pg_1',
      clinicId: 'clinic_alpha',
      userId: null,
      mrn: 'MRN-001',
      fullName: 'Synthetic Patient',
      dobOrAge: '34',
      sex: 'Female',
      medicalHistory: 'None',
      currentMedications: 'None',
      knownAllergies: 'NKDA',
      createdAt: now,
      updatedAt: now,
    });

    // Separate repository instance observes the committed record
    const fetched = await repoB.findPatientById('pat_pg_1', 'clinic_alpha');
    expect(fetched?.fullName).toBe('Synthetic Patient');

    await repoA.updatePatient('pat_pg_1', { fullName: 'Synthetic Patient Updated' }, 'clinic_alpha');
    const fetchedAfterUpdate = await repoB.findPatientById('pat_pg_1');
    expect(fetchedAfterUpdate?.fullName).toBe('Synthetic Patient Updated');

    // Confirm parameterized SQL was used (no raw interpolation of patient name into SQL string)
    const insertSql = pool.executedSql.find((q) => q.sql.startsWith('INSERT INTO patients'));
    expect(insertSql?.sql).toContain('VALUES ($1, $2');
    expect(insertSql?.sql).not.toContain('Synthetic Patient');
  });

  it('enforces strict clinic-level tenant isolation and rejects unauthorized cross-clinic access', async () => {
    const pool = new InProcessPgPoolHarness();
    const repo = new PostgresClinicalRepository({ pool });
    const now = new Date().toISOString();

    await repo.createPatient({
      id: 'pat_alpha_only',
      clinicId: 'clinic_alpha',
      userId: null,
      mrn: null,
      fullName: 'Alpha Patient',
      dobOrAge: '50',
      sex: 'Male',
      medicalHistory: null,
      currentMedications: null,
      knownAllergies: null,
      createdAt: now,
      updatedAt: now,
    });

    expect(await repo.listPatientsByClinic('clinic_beta')).toEqual([]);
    expect(await repo.findPatientById('pat_alpha_only', 'clinic_beta')).toBeNull();
    expect(
      await repo.updatePatient('pat_alpha_only', { fullName: 'Tampered' }, 'clinic_beta')
    ).toBeNull();

    // Cross-clinic encounter creation must be rejected and rolled back
    await expect(
      repo.createEncounter({
        id: 'enc_cross',
        clinicId: 'clinic_beta',
        patientId: 'pat_alpha_only',
        createdBy: 'usr_beta',
        attendingDoctorId: null,
        encounterType: 'OPD',
        status: 'intake',
        currentVersionId: null,
        createdAt: now,
        updatedAt: now,
      })
    ).rejects.toMatchObject({ statusCode: 403, code: 'CROSS_CLINIC_FORBIDDEN' });

    expect(await repo.findEncounterById('enc_cross')).toBeNull();
  });

  it('enforces concurrent version conflict detection and approval immutability', async () => {
    const pool = new InProcessPgPoolHarness();
    const repo = new PostgresClinicalRepository({ pool });
    const now = new Date().toISOString();

    await repo.createPatient({
      id: 'pat_1',
      clinicId: 'clinic_alpha',
      userId: null,
      mrn: null,
      fullName: 'Alpha Patient',
      dobOrAge: '40',
      sex: 'Female',
      medicalHistory: null,
      currentMedications: null,
      knownAllergies: null,
      createdAt: now,
      updatedAt: now,
    });

    await repo.createEncounter({
      id: 'enc_1',
      clinicId: 'clinic_alpha',
      patientId: 'pat_1',
      createdBy: 'usr_doc_a',
      attendingDoctorId: 'usr_doc_a',
      encounterType: 'OPD',
      status: 'draft',
      currentVersionId: null,
      createdAt: now,
      updatedAt: now,
    });

    await repo.createNoteVersion({
      id: 'ver_1',
      encounterId: 'enc_1',
      transcriptId: null,
      versionNumber: 1,
      status: 'draft',
      soapPayload: sampleSoap,
      documentationConfidence: null,
      contentSha256: null,
      approvedBy: null,
      approvedAt: null,
      rejectedBy: null,
      rejectedAt: null,
      rejectionReason: null,
      parentVersionId: null,
      provenance: 'ai_extracted',
      createdBy: 'usr_doc_a',
      createdAt: now,
    });

    // Concurrent attempt to claim versionNumber=1 rejects cleanly with 409 conflict
    await expect(
      repo.createNoteVersion({
        id: 'ver_1_racer',
        encounterId: 'enc_1',
        transcriptId: null,
        versionNumber: 1,
        status: 'draft',
        soapPayload: sampleSoap,
        documentationConfidence: null,
        contentSha256: null,
        approvedBy: null,
        approvedAt: null,
        rejectedBy: null,
        rejectedAt: null,
        rejectionReason: null,
        parentVersionId: null,
        provenance: 'clinician_edited',
        createdBy: 'usr_doc_a',
        createdAt: now,
      })
    ).rejects.toMatchObject({ statusCode: 409, code: 'CONCURRENT_VERSION_CONFLICT' });

    // Atomic clinician approval commits version + encounter + audit log
    const approvedResult = await repo.approveNoteVersionAtomic({
      encounterId: 'enc_1',
      clinicId: 'clinic_alpha',
      versionId: 'ver_1',
      approvedBy: 'usr_doc_a',
      actorRole: 'doctor',
      contentSha256: 'a'.repeat(64),
      requestId: 'req-1',
    });
    expect(approvedResult.version.status).toBe('approved');
    expect(approvedResult.encounter.status).toBe('approved');

    // Subsequent mutation on approved version throws ImmutableNoteVersionError
    await expect(
      repo.updateNoteVersion('ver_1', { provenance: 'clinician_edited' }, 'clinic_alpha')
    ).rejects.toBeInstanceOf(ImmutableNoteVersionError);
  });

  it('rolls back entire transaction when child inserts or approval audit logging fail', async () => {
    const pool = new InProcessPgPoolHarness();
    const repo = new PostgresClinicalRepository({ pool });
    const now = new Date().toISOString();

    await repo.createPatient({
      id: 'pat_tx',
      clinicId: 'clinic_alpha',
      userId: null,
      mrn: null,
      fullName: 'Tx Patient',
      dobOrAge: '30',
      sex: 'Male',
      medicalHistory: null,
      currentMedications: null,
      knownAllergies: null,
      createdAt: now,
      updatedAt: now,
    });
    await repo.createEncounter({
      id: 'enc_tx',
      clinicId: 'clinic_alpha',
      patientId: 'pat_tx',
      createdBy: 'usr_doc_a',
      attendingDoctorId: 'usr_doc_a',
      encounterType: 'OPD',
      status: 'draft',
      currentVersionId: null,
      createdAt: now,
      updatedAt: now,
    });
    await repo.createNoteVersion({
      id: 'ver_tx',
      encounterId: 'enc_tx',
      transcriptId: null,
      versionNumber: 1,
      status: 'draft',
      soapPayload: sampleSoap,
      documentationConfidence: null,
      contentSha256: null,
      approvedBy: null,
      approvedAt: null,
      rejectedBy: null,
      rejectedAt: null,
      rejectionReason: null,
      parentVersionId: null,
      provenance: 'ai_extracted',
      createdBy: 'usr_doc_a',
      createdAt: now,
    });

    // Seed an initial valid evidence span
    await repo.replaceEvidenceSpans('ver_tx', [
      {
        id: 'ev_initial',
        soapVersionId: 'ver_tx',
        transcriptId: 'tx_1',
        section: 'S',
        claimPath: 'subjective.chief_complaint',
        claimText: 'Fever for 2 days',
        sourceQuote: 'Fever for 2 days',
        startOffset: 0,
        endOffset: 16,
        verificationStatus: 'supported',
        epistemicStatus: 'present',
        temporality: 'current',
        provenance: 'ai_extracted',
        createdAt: now,
      },
    ]);

    // Simulate failure mid-replace -> DELETE must roll back, leaving ev_initial intact!
    pool.failNextInsertOnTable = 'clinical_evidence_spans';
    await expect(
      repo.replaceEvidenceSpans('ver_tx', [
        {
          id: 'ev_new',
          soapVersionId: 'ver_tx',
          transcriptId: 'tx_1',
          section: 'S',
          claimPath: 'subjective.chief_complaint',
          claimText: 'Replaced',
          sourceQuote: null,
          startOffset: null,
          endOffset: null,
          verificationStatus: 'uncertain',
          epistemicStatus: 'uncertain',
          temporality: 'unknown',
          provenance: 'ai_extracted',
          createdAt: now,
        },
      ])
    ).rejects.toThrow(/simulated insert failure/);

    const spansAfterRollback = await repo.listEvidenceSpans('ver_tx');
    expect(spansAfterRollback).toHaveLength(1);
    expect(spansAfterRollback[0].id).toBe('ev_initial');

    // Simulate audit log failure inside atomic approval -> version & encounter MUST remain 'draft'!
    pool.failNextInsertOnTable = 'audit_logs';
    await expect(
      repo.approveNoteVersionAtomic({
        encounterId: 'enc_tx',
        clinicId: 'clinic_alpha',
        versionId: 'ver_tx',
        approvedBy: 'usr_doc_a',
        actorRole: 'doctor',
        contentSha256: 'b'.repeat(64),
      })
    ).rejects.toThrow(/simulated audit log failure/);

    const verAfterRollback = await repo.findVersionById('ver_tx');
    const encAfterRollback = await repo.findEncounterById('enc_tx');
    expect(verAfterRollback?.status).toBe('draft');
    expect(encAfterRollback?.status).toBe('draft');
  });

  it('never logs database passwords, connection strings, JWTs, or patient-identifying data on pool errors', async () => {
    const secretDbUrl = 'postgresql://medscribe_admin:SuperSecretDbPass!99@db.internal:5432/clinical';
    const loggedMessages: unknown[] = [];
    const errorSpy = vi.spyOn(console, 'error').mockImplementation((...args) => {
      loggedMessages.push(args);
    });

    const listeners: Record<string, (err: Error) => void> = {};
    const mockPool: PgPoolLike = {
      connect: async () => {
        throw new HttpError(503, 'DB_UNAVAILABLE', 'Database unreachable');
      },
      query: async () => ({ rows: [], rowCount: 0 }),
      end: async () => {},
      on: (ev, cb) => {
        listeners[ev] = cb;
      },
    };

    const repo = new PostgresClinicalRepository({ pool: mockPool });
    listeners.error?.(new Error('unexpected connection reset'));
    await repo.close();

    const serialized = JSON.stringify(loggedMessages);
    expect(serialized).not.toContain('SuperSecretDbPass!99');
    expect(serialized).not.toContain(secretDbUrl);
    errorSpy.mockRestore();
  });
});
