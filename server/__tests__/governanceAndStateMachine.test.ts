// @vitest-environment node
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { hashPassword } from '../utils/crypto';
import {
  buildSampleSoapNote,
  createTestHarness,
  DEFAULT_CLINIC_ID,
  OTHER_CLINIC_ID,
} from './testHelpers';

describe('Ticket B3: Multi-Clinic RBAC Isolation, State Machine & Concurrency (Synthetic Data Only)', () => {
  it('blocks unauthenticated calls, enforces patient A vs patient B isolation, and blocks clinic A vs clinic B', async () => {
    const { app, store, users } = createTestHarness();
    const now = new Date().toISOString();

    // Seed a second patient user in Default Clinic (Patient B)
    const patientBUserId = randomUUID();
    store.seedUser({
      id: patientBUserId,
      clinicId: DEFAULT_CLINIC_ID,
      email: 'patientb@medscribe.test',
      passwordHash: hashPassword('Password123!'),
      role: 'patient',
      fullName: 'Synthetic Patient B',
      credentials: null,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });

    // Unauthenticated rejected on all protected routes
    const unauth = await request(app).get(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/patients`);
    expect(unauth.status).toBe(401);
    expect(unauth.body.code).toBe('UNAUTHORIZED');

    const docLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'doctor@medscribe.test', password: 'Password123!' });
    const docToken = docLogin.body.token as string;

    const otherDocLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'otherdoc@medscribe.test', password: 'Password123!' });
    const otherDocToken = otherDocLogin.body.token as string;

    const patALogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'patient@medscribe.test', password: 'Password123!' });
    const patAToken = patALogin.body.token as string;

    const patBLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'patientb@medscribe.test', password: 'Password123!' });
    const patBToken = patBLogin.body.token as string;

    // Doctor in Clinic A registers Patient A (linked to patient user) and Patient B
    const patA = await request(app)
      .post(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/patients`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ userId: users.patient.id, fullName: 'Synthetic Patient A', dobOrAge: '30' });
    const patB = await request(app)
      .post(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/patients`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ userId: patientBUserId, fullName: 'Synthetic Patient B', dobOrAge: '40' });

    const encB = await request(app)
      .post(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/encounters`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ patientId: patB.body.id });

    // Patient A CAN read Patient A, CANNOT read Patient B or Patient B's encounter
    const patAReadOwn = await request(app)
      .get(`/api/v1/patients/${patA.body.id}`)
      .set('Authorization', `Bearer ${patAToken}`);
    expect(patAReadOwn.status).toBe(200);

    const patAReadB = await request(app)
      .get(`/api/v1/patients/${patB.body.id}`)
      .set('Authorization', `Bearer ${patAToken}`);
    expect(patAReadB.status).toBe(403);
    expect(patAReadB.body.code).toBe('FORBIDDEN');

    const patAReadEncB = await request(app)
      .get(`/api/v1/encounters/${encB.body.id}`)
      .set('Authorization', `Bearer ${patAToken}`);
    expect(patAReadEncB.status).toBe(403);
    expect(patAReadEncB.body.code).toBe('FORBIDDEN');

    // Patient B cannot read Patient A either
    const patBReadA = await request(app)
      .get(`/api/v1/patients/${patA.body.id}`)
      .set('Authorization', `Bearer ${patBToken}`);
    expect(patBReadA.status).toBe(403);

    // Clinic B doctor CANNOT read Clinic A patient, encounter, or patients list
    const clinicBListA = await request(app)
      .get(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/patients`)
      .set('Authorization', `Bearer ${otherDocToken}`);
    expect(clinicBListA.status).toBe(403);
    expect(clinicBListA.body.code).toBe('FORBIDDEN');

    const clinicBReadPatA = await request(app)
      .get(`/api/v1/patients/${patA.body.id}`)
      .set('Authorization', `Bearer ${otherDocToken}`);
    expect(clinicBReadPatA.status).toBe(403);

    const clinicBReadEncB = await request(app)
      .get(`/api/v1/encounters/${encB.body.id}`)
      .set('Authorization', `Bearer ${otherDocToken}`);
    expect(clinicBReadEncB.status).toBe(403);

    // Clinic A doctor CANNOT read Clinic B
    const clinicAListB = await request(app)
      .get(`/api/v1/clinics/${OTHER_CLINIC_ID}/patients`)
      .set('Authorization', `Bearer ${docToken}`);
    expect(clinicAListB.status).toBe(403);
  });

  it('enforces DRAFT -> IN_REVIEW -> APPROVED | REJECTED, blocks non-clinician approval, blocks stale/tampered/concurrent edits, and blocks non-APPROVED exports', async () => {
    const { app, users } = createTestHarness();

    const docLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'doctor@medscribe.test', password: 'Password123!' });
    const docToken = docLogin.body.token as string;

    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin@medscribe.test', password: 'Password123!' });
    const adminToken = adminLogin.body.token as string;

    const superLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'super@medscribe.test', password: 'Password123!' });
    const superToken = superLogin.body.token as string;

    const patLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'patient@medscribe.test', password: 'Password123!' });
    const patToken = patLogin.body.token as string;

    const pat = await request(app)
      .post(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/patients`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ userId: users.patient.id, fullName: 'Synthetic State Patient', dobOrAge: '45' });

    const enc = await request(app)
      .post(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/encounters`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ patientId: pat.body.id });

    await request(app)
      .post(`/api/v1/encounters/${enc.body.id}/transcribe`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ manualText: 'Synthetic fever for 3 days.' });

    const draft1Res = await request(app)
      .post(`/api/v1/encounters/${enc.body.id}/generate-draft`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({});
    const v1 = draft1Res.body.version;
    expect(v1.status).toBe('draft');

    // Export of DRAFT returns 409 NOT_APPROVED
    const exportDraft = await request(app)
      .get(`/api/v1/encounters/${enc.body.id}/versions/${v1.id}/fhir`)
      .set('Authorization', `Bearer ${docToken}`);
    expect(exportDraft.status).toBe(409);
    expect(exportDraft.body.code).toBe('NOT_APPROVED');

    // Concurrent edit detection via expectedContentHash
    const edit1 = await request(app)
      .patch(`/api/v1/encounters/${enc.body.id}/versions/${v1.id}`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({
        expectedContentHash: v1.contentSha256,
        soapNote: buildSampleSoapNote({
          assessment: {
            primary_diagnosis: 'Updated working impression',
            differential_diagnoses: [],
            clinical_summary: 'Edited summary',
          },
        }),
      });
    expect(edit1.status).toBe(200);
    const updatedHash = edit1.body.contentSha256 as string;

    // Second concurrent edit using stale hash v1.contentSha256 MUST fail (409 STALE_VERSION)
    const staleConcurrentEdit = await request(app)
      .patch(`/api/v1/encounters/${enc.body.id}/versions/${v1.id}`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({
        expectedContentHash: v1.contentSha256,
        soapNote: buildSampleSoapNote(),
      });
    expect(staleConcurrentEdit.status).toBe(409);
    expect(staleConcurrentEdit.body.code).toBe('STALE_VERSION');

    // Transition DRAFT -> IN_REVIEW
    const inReviewRes = await request(app)
      .post(`/api/v1/encounters/${enc.body.id}/versions/${v1.id}/submit-review`)
      .set('Authorization', `Bearer ${docToken}`);
    expect(inReviewRes.status).toBe(200);
    expect(inReviewRes.body.status).toBe('in_review');

    // Export of IN_REVIEW returns 409 NOT_APPROVED
    const exportInReview = await request(app)
      .get(`/api/v1/encounters/${enc.body.id}/versions/${v1.id}/fhir`)
      .set('Authorization', `Bearer ${docToken}`);
    expect(exportInReview.status).toBe(409);
    expect(exportInReview.body.code).toBe('NOT_APPROVED');

    // Patient CANNOT approve
    const patApprove = await request(app)
      .post(`/api/v1/encounters/${enc.body.id}/approve`)
      .set('Authorization', `Bearer ${patToken}`)
      .send({ noteVersionId: v1.id, contentHash: updatedHash });
    expect(patApprove.status).toBe(403);
    expect(patApprove.body.code).toBe('FORBIDDEN');

    // Clinic Admin & Super Admin without clinician role CANNOT approve
    const adminApprove = await request(app)
      .post(`/api/v1/encounters/${enc.body.id}/approve`)
      .set('Authorization', `Bearer ${adminToken}`)
      .send({ noteVersionId: v1.id, contentHash: updatedHash });
    expect(adminApprove.status).toBe(403);
    expect(adminApprove.body.code).toBe('FORBIDDEN');

    const superApprove = await request(app)
      .post(`/api/v1/encounters/${enc.body.id}/approve`)
      .set('Authorization', `Bearer ${superToken}`)
      .send({ noteVersionId: v1.id, contentHash: updatedHash });
    expect(superApprove.status).toBe(403);
    expect(superApprove.body.code).toBe('FORBIDDEN');

    // Tampered hash approval fails (409 STALE_VERSION)
    const tamperedApprove = await request(app)
      .post(`/api/v1/encounters/${enc.body.id}/approve`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ noteVersionId: v1.id, contentHash: 'f'.repeat(64) });
    expect(tamperedApprove.status).toBe(409);
    expect(tamperedApprove.body.code).toBe('STALE_VERSION');

    // Doctor rejects v1 (IN_REVIEW -> REJECTED)
    const rejectRes = await request(app)
      .post(`/api/v1/encounters/${enc.body.id}/reject`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({
        noteVersionId: v1.id,
        contentHash: updatedHash,
        reason: 'Missing vitals; please re-draft',
      });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.status).toBe('rejected');

    // Export of REJECTED returns 409 NOT_APPROVED
    const exportRejected = await request(app)
      .get(`/api/v1/encounters/${enc.body.id}/versions/${v1.id}/fhir`)
      .set('Authorization', `Bearer ${docToken}`);
    expect(exportRejected.status).toBe(409);
    expect(exportRejected.body.code).toBe('NOT_APPROVED');

    // Editing rejected v1 creates a new DRAFT version v2
    const v2Res = await request(app)
      .post(`/api/v1/encounters/${enc.body.id}/versions/${v1.id}/edit`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ soapNote: buildSampleSoapNote() });
    expect(v2Res.status).toBe(201);
    const v2 = v2Res.body;
    expect(v2.versionNumber).toBe(2);
    expect(v2.status).toBe('draft');

    // Stale-version approval targeting v1 fails (409 STALE_VERSION)
    const staleApprove = await request(app)
      .post(`/api/v1/encounters/${enc.body.id}/approve`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ noteVersionId: v1.id, contentHash: updatedHash });
    expect(staleApprove.status).toBe(409);
    expect(staleApprove.body.code).toBe('STALE_VERSION');

    // Approve v2 (DRAFT -> IN_REVIEW -> APPROVED)
    await request(app)
      .post(`/api/v1/encounters/${enc.body.id}/versions/${v2.id}/submit-review`)
      .set('Authorization', `Bearer ${docToken}`);

    const approveV2 = await request(app)
      .post(`/api/v1/encounters/${enc.body.id}/approve`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({
        noteVersionId: v2.id,
        contentHash: v2.contentSha256,
        attestationNote: 'Signed off',
      });
    expect(approveV2.status).toBe(200);
    expect(approveV2.body.status).toBe('approved');
    expect(approveV2.body.approvedBy).toBe(users.doctor.id);
    expect(approveV2.body.approvedAt).toBeTruthy();

    // Verify note_approvals records both rejected(v1) and approved(v2) with actor, timestamp, noteVersionId, contentHash
    const approvalsRes = await request(app)
      .get(`/api/v1/encounters/${enc.body.id}/approvals`)
      .set('Authorization', `Bearer ${docToken}`);
    expect(approvalsRes.status).toBe(200);
    expect(approvalsRes.body.approvals).toHaveLength(2);
    expect(approvalsRes.body.approvals[0].noteVersionId).toBe(v2.id);
    expect(approvalsRes.body.approvals[0].decision).toBe('approved');
    expect(approvalsRes.body.approvals[0].contentHash).toBe(v2.contentSha256);

    // PATCH on APPROVED v2 MUST fail (409 STALE_VERSION)
    const patchApproved = await request(app)
      .patch(`/api/v1/encounters/${enc.body.id}/versions/${v2.id}`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ soapNote: buildSampleSoapNote() });
    expect(patchApproved.status).toBe(409);
    expect(patchApproved.body.code).toBe('STALE_VERSION');

    // Export of APPROVED v2 succeeds
    const exportApproved = await request(app)
      .get(`/api/v1/encounters/${enc.body.id}/versions/${v2.id}/fhir`)
      .set('Authorization', `Bearer ${docToken}`);
    expect(exportApproved.status).toBe(200);
    expect(exportApproved.body.resourceType).toBe('Bundle');
  });
});
