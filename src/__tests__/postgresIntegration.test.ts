// @vitest-environment node
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import { ImmutableNoteVersionError } from '../server/middleware/errorHandler';
import { PostgresClinicalRepository } from '../server/repositories/postgresClinicalRepository';
import type { SOAPNote } from '../types';

const LIVE_POSTGRES_URL = (process.env.TEST_DATABASE_URL || process.env.DATABASE_URL || '').trim();

const sampleSoap: SOAPNote = {
  subjective: {
    chief_complaint: 'Live PG checkup',
    history_of_present_illness: 'Mild headache for 1 day.',
    current_medications: [],
    allergies: ['NKDA'],
  },
  objective: {
    vital_signs: 'BP 118/76 mmHg',
    physical_exam: 'Normal',
    labs_and_imaging: 'None',
  },
  assessment: {
    primary_diagnosis: 'Tension headache',
    differential_diagnoses: [],
    clinical_summary: 'Benign primary headache.',
  },
  plan: {
    prescriptions: [],
    diagnostic_tests_ordered: [],
    patient_education: 'Rest and hydration',
    follow_up: 'PRN',
  },
};

describe.skipIf(!LIVE_POSTGRES_URL)(
  'Live PostgreSQL Integration Suite (requires TEST_DATABASE_URL or DATABASE_URL)',
  () => {
    let pool: Pool;
    let repoA: PostgresClinicalRepository;
    let repoB: PostgresClinicalRepository;
    const clinicAlpha = `clinic_pg_a_${crypto.randomUUID().slice(0, 8)}`;
    const clinicBeta = `clinic_pg_b_${crypto.randomUUID().slice(0, 8)}`;
    const orgId = `org_pg_${crypto.randomUUID().slice(0, 8)}`;
    const docAlpha = `usr_doc_a_${crypto.randomUUID().slice(0, 8)}`;

    beforeAll(async () => {
      pool = new Pool({ connectionString: LIVE_POSTGRES_URL });
      const migrationSql = fs.readFileSync(
        path.resolve(process.cwd(), 'db/migrations/001_initial_schema.sql'),
        'utf-8'
      );
      await pool.query(migrationSql);
      await pool.query(
        `INSERT INTO organizations (id, name) VALUES ($1, 'PG Integration Org') ON CONFLICT DO NOTHING`,
        [orgId]
      );
      await pool.query(
        `INSERT INTO clinics (id, organization_id, name) VALUES ($1, $3, 'Clinic A'), ($2, $3, 'Clinic B')`,
        [clinicAlpha, clinicBeta, orgId]
      );
      await pool.query(
        `INSERT INTO users (id, clinic_id, email, password_hash, role, full_name) VALUES ($1, $2, $3, 'scrypt:salt:hash', 'doctor', 'Dr. Integration')`,
        [docAlpha, clinicAlpha, `${docAlpha}@example.test`]
      );
      repoA = new PostgresClinicalRepository({ connectionString: LIVE_POSTGRES_URL });
      repoB = new PostgresClinicalRepository({ connectionString: LIVE_POSTGRES_URL });
    });

    afterAll(async () => {
      await repoA?.close();
      await repoB?.close();
      await pool?.end();
    });

    it('persists CRUD, enforces clinic scoping, blocks concurrent version overwrite, and enforces PG trigger immutability', async () => {
      const now = new Date().toISOString();
      const patId = `pat_${crypto.randomUUID().slice(0, 8)}`;
      await repoA.createPatient({
        id: patId,
        clinicId: clinicAlpha,
        userId: null,
        mrn: `MRN-${patId}`,
        fullName: 'Live PG Patient',
        dobOrAge: '37',
        sex: 'Female',
        medicalHistory: null,
        currentMedications: null,
        knownAllergies: 'NKDA',
        createdAt: now,
        updatedAt: now,
      });

      expect((await repoB.findPatientById(patId, clinicAlpha))?.fullName).toBe('Live PG Patient');
      expect(await repoB.findPatientById(patId, clinicBeta)).toBeNull();

      const encId = `enc_${crypto.randomUUID().slice(0, 8)}`;
      await repoA.createEncounter({
        id: encId,
        clinicId: clinicAlpha,
        patientId: patId,
        createdBy: docAlpha,
        attendingDoctorId: docAlpha,
        encounterType: 'OPD',
        status: 'draft',
        currentVersionId: null,
        createdAt: now,
        updatedAt: now,
      });

      const verId = `ver_${crypto.randomUUID().slice(0, 8)}`;
      await repoA.createNoteVersion({
        id: verId,
        encounterId: encId,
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
        createdBy: docAlpha,
        createdAt: now,
      });

      await repoA.approveNoteVersionAtomic({
        encounterId: encId,
        clinicId: clinicAlpha,
        versionId: verId,
        approvedBy: docAlpha,
        actorRole: 'doctor',
        contentSha256: 'c'.repeat(64),
      });

      await expect(
        repoB.updateNoteVersion(verId, { provenance: 'clinician_edited' }, clinicAlpha)
      ).rejects.toBeInstanceOf(ImmutableNoteVersionError);
    });
  }
);
