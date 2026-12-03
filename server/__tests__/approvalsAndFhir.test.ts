// @vitest-environment node
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildSampleSoapNote, createTestHarness, DEFAULT_CLINIC_ID } from './testHelpers';

describe('Approvals Bound to Version+Hash, Immutability, Approved-Only FHIR Export & Audit', () => {
  it('enforces doctor-only approval bound to versionId + contentHash, spawns new draft on edit, exports approved-only FHIR, and never logs PHI', async () => {
    const { app } = createTestHarness();

    const docLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'doctor@medscribe.test', password: 'Password123!' });
    const docToken = docLogin.body.token as string;

    const recLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'reception@medscribe.test', password: 'Password123!' });
    const recToken = recLogin.body.token as string;

    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin@medscribe.test', password: 'Password123!' });
    const adminToken = adminLogin.body.token as string;

    // 1. Setup patient, encounter, transcript, draft v1
    const patient = await request(app)
      .post(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/patients`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ fullName: 'PHI Patient Name', dobOrAge: '50', sex: 'Male' });

    const encounter = await request(app)
      .post(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/encounters`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ patientId: patient.body.id });

    await request(app)
      .post(`/api/v1/encounters/${encounter.body.id}/transcribe`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ manualText: 'Sensitive transcript PHI: high fever and chills for 3 days.' });

    const draft = await request(app)
      .post(`/api/v1/encounters/${encounter.body.id}/generate-draft`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({});
    const v1 = draft.body.version;
    expect(v1.versionNumber).toBe(1);
    expect(v1.status).toBe('draft');

    // 2. FHIR export on unapproved draft MUST fail (409 NOT_APPROVED)
    const draftExport = await request(app)
      .get(`/api/v1/encounters/${encounter.body.id}/versions/${v1.id}/fhir`)
      .set('Authorization', `Bearer ${docToken}`);
    expect(draftExport.status).toBe(409);
    expect(draftExport.body.code).toBe('NOT_APPROVED');

    // 3. Non-doctor (receptionist) CANNOT approve
    const recApprove = await request(app)
      .post(`/api/v1/encounters/${encounter.body.id}/approve`)
      .set('Authorization', `Bearer ${recToken}`)
      .send({ noteVersionId: v1.id, contentHash: v1.contentSha256 });
    expect(recApprove.status).toBe(403);

    // 4. Doctor approval with wrong hash MUST fail (409 STALE_VERSION)
    const badHashApprove = await request(app)
      .post(`/api/v1/encounters/${encounter.body.id}/approve`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ noteVersionId: v1.id, contentHash: '0'.repeat(64) });
    expect(badHashApprove.status).toBe(409);
    expect(badHashApprove.body.code).toBe('STALE_VERSION');

    // 5. Doctor approves v1 with exact versionId + contentHash
    const approved = await request(app)
      .post(`/api/v1/encounters/${encounter.body.id}/approve`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({
        noteVersionId: v1.id,
        contentHash: v1.contentSha256,
        attestationNote: 'Reviewed transcript and safety alerts',
      });
    expect(approved.status).toBe(200);
    expect(approved.body.status).toBe('approved');
    expect(approved.body.approvedBy).toBeTruthy();
    expect(approved.body.approvedAt).toBeTruthy();

    // 6. FHIR export succeeds ONLY on approved v1, keeps ICD-10 unconfirmed, and handles rx.duration cleanly
    const fhirRes = await request(app)
      .get(`/api/v1/encounters/${encounter.body.id}/versions/${v1.id}/fhir`)
      .set('Authorization', `Bearer ${docToken}`);
    expect(fhirRes.status).toBe(200);
    expect(fhirRes.body.resourceType).toBe('Bundle');
    const cond = fhirRes.body.entry.find(
      (e: { resource: { resourceType: string } }) => e.resource.resourceType === 'Condition'
    );
    expect(cond.resource.verificationStatus.coding[0].code).toBe('unconfirmed');
    const comp = fhirRes.body.entry.find(
      (e: { resource: { resourceType: string } }) => e.resource.resourceType === 'Composition'
    );
    expect(comp.resource.status).toBe('final');
    expect(comp.resource.identifier.value).toBe(v1.contentSha256);

    // 7. PATCH on an APPROVED version MUST fail (409 STALE_VERSION), while /edit spawns v2 draft without mutating v1
    const editedSoap = buildSampleSoapNote({
      assessment: {
        primary_diagnosis: 'Confirmed uncomplicated malaria',
        differential_diagnoses: ['Dengue fever'],
        clinical_summary: 'Updated assessment after review.',
      },
      plan: {
        prescriptions: [
          {
            medication: 'Paracetamol',
            dosage: '500mg',
            frequency: 'TID',
            instructions: 'After meals',
          },
        ],
        diagnostic_tests_ordered: [],
        patient_education: 'Hydration',
        follow_up: '48 hours',
      },
    });
    const patchApproved = await request(app)
      .patch(`/api/v1/encounters/${encounter.body.id}/versions/${v1.id}`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ soapNote: editedSoap });
    expect(patchApproved.status).toBe(409);
    expect(patchApproved.body.code).toBe('STALE_VERSION');

    const v2Edit = await request(app)
      .post(`/api/v1/encounters/${encounter.body.id}/versions/${v1.id}/edit`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ soapNote: editedSoap });
    expect(v2Edit.status).toBe(201);
    expect(v2Edit.body.versionNumber).toBe(2);
    expect(v2Edit.body.status).toBe('draft');
    expect(v2Edit.body.parentVersionId).toBe(v1.id);

    // v2 draft cannot be exported until approved, while v1 remains immutable & approved
    const v2Export = await request(app)
      .get(`/api/v1/encounters/${encounter.body.id}/versions/${v2Edit.body.id}/fhir`)
      .set('Authorization', `Bearer ${docToken}`);
    expect(v2Export.status).toBe(409);

    const versionsRes = await request(app)
      .get(`/api/v1/encounters/${encounter.body.id}/versions`)
      .set('Authorization', `Bearer ${docToken}`);
    expect(versionsRes.body.versions).toHaveLength(2);
    const v1After = versionsRes.body.versions.find((v: { id: string }) => v.id === v1.id);
    expect(v1After.status).toBe('approved');
    expect(v1After.contentSha256).toBe(v1.contentSha256);

    // 8. Audit logs exist and NEVER contain raw PHI/transcript text
    const auditRes = await request(app)
      .get(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/audit-logs`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(auditRes.status).toBe(200);
    expect(auditRes.body.total).toBeGreaterThanOrEqual(5);
    const serializedAudit = JSON.stringify(auditRes.body.logs);
    expect(serializedAudit).not.toContain('Sensitive transcript PHI');
    expect(serializedAudit).not.toContain('PHI Patient Name');
  });
});
