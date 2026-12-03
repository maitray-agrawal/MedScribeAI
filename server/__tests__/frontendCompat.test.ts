// @vitest-environment node
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { buildSampleSoapNote, createTestHarness, DEFAULT_CLINIC_ID } from './testHelpers';

describe('Frontend Compatibility Routes & Safety Lock', () => {
  it('supports PatientInfo shape, standalone IE/Verify/Draft/Audio compat routes, versions/latest/fhir gate, audit events alias, and encounter delete guard', async () => {
    const { app, store } = createTestHarness({
      asrAdapter: {
        transcribe: async () => ({
          rawText: 'Patient reports high fever and chills for 3 days',
          detectedLanguage: 'en',
          modelId: 'whisper-mock',
          latencyMs: 5,
        }),
      },
    });

    const docLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'doctor@medscribe.test', password: 'Password123!' });
    const docToken = docLogin.body.token as string;

    const adminLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'admin@medscribe.test', password: 'Password123!' });
    const adminToken = adminLogin.body.token as string;

    // 1. Create patient using frontend PatientInfo fields (name, age)
    const patientRes = await request(app)
      .post(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/patients`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ name: 'Kwame Mensah', age: 28, sex: 'Male', knownAllergies: 'Penicillin' });
    expect(patientRes.status).toBe(201);
    expect(patientRes.body.fullName).toBe('Kwame Mensah');

    // 2. Standalone audio transcribe returns TranscriptComparison shape
    const audioRes = await request(app)
      .post('/api/v1/audio/transcribe')
      .set('Authorization', `Bearer ${docToken}`)
      .send({ audioBase64: 'ZmFrZS1hdWRpbw==', audioMimeType: 'audio/webm', language: 'en' });
    expect(audioRes.status).toBe(200);
    expect(audioRes.body.rawText).toContain('high fever and chills for 3 days');
    expect(audioRes.body.manualReviewRequired).toBe(true);

    // 3. Standalone IE extract returns candidate-only normalizations
    const ieRes = await request(app)
      .post('/api/v1/ie/extract')
      .set('Authorization', `Bearer ${docToken}`)
      .send({ transcript: 'Patient reports high fever and chills for 3 days.' });
    expect(ieRes.status).toBe(200);
    expect(ieRes.body.isCandidateOnly).toBe(true);

    // 4. Standalone /api/v1/soap/draft always stays draft (never approved)
    const draftRes = await request(app)
      .post('/api/v1/soap/draft')
      .set('Authorization', `Bearer ${docToken}`)
      .send({
        patientInfo: { name: 'Kwame Mensah', age: 28, knownAllergies: 'Penicillin' },
        transcript: 'Patient reports high fever and chills for 3 days.',
      });
    expect(draftRes.status).toBe(200);
    expect(draftRes.body.workflow_status).toBe('draft');
    expect(draftRes.body.soapNote.workflow_status).toBe('draft');

    // 5. Standalone /api/v1/verify returns frontend EvidenceSpan labels
    const verifyRes = await request(app)
      .post('/api/v1/verify')
      .set('Authorization', `Bearer ${docToken}`)
      .send({
        transcript: 'Patient reports high fever and chills for 3 days.',
        soapNote: buildSampleSoapNote(),
      });
    expect(verifyRes.status).toBe(200);
    expect(Array.isArray(verifyRes.body.evidenceSpans)).toBe(true);
    expect(verifyRes.body.evidenceSpans[0].label).toBe('SUPPORTED');

    // 6. Create encounter, add draft via POST /versions (cannot force approved), verify latest FHIR lock
    const encRes = await request(app)
      .post(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/encounters`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ patientId: patientRes.body.id, encounterType: 'Acute Visit' });
    expect(encRes.status).toBe(201);

    const verRes = await request(app)
      .post(`/api/v1/encounters/${encRes.body.id}/versions`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ soapNote: buildSampleSoapNote(), status: 'approved' });
    expect(verRes.status).toBe(201);
    expect(verRes.body.status).toBe('draft'); // cannot bypass approval gate

    // Unapproved /versions/latest/fhir MUST fail with 409 NOT_APPROVED
    const blockedLatestFhir = await request(app)
      .get(`/api/v1/encounters/${encRes.body.id}/versions/latest/fhir`)
      .set('Authorization', `Bearer ${docToken}`);
    expect(blockedLatestFhir.status).toBe(409);
    expect(blockedLatestFhir.body.code).toBe('NOT_APPROVED');

    // Encounter extract works
    await store.createTranscript({
      encounterId: encRes.body.id,
      sourceType: 'manual',
      rawText: 'Patient reports high fever and chills for 3 days.',
    });
    const encExtract = await request(app)
      .post(`/api/v1/encounters/${encRes.body.id}/extract`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({});
    expect(encExtract.status).toBe(200);
    expect(encExtract.body.isCandidateOnly).toBe(true);

    // Doctor approves v1 -> /versions/latest/fhir now succeeds
    const approveRes = await request(app)
      .post(`/api/v1/encounters/${encRes.body.id}/approve`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ noteVersionId: verRes.body.id, contentHash: verRes.body.contentSha256 });
    expect(approveRes.status).toBe(200);

    const allowedLatestFhir = await request(app)
      .get(`/api/v1/encounters/${encRes.body.id}/versions/latest/fhir`)
      .set('Authorization', `Bearer ${docToken}`);
    expect(allowedLatestFhir.status).toBe(200);
    expect(allowedLatestFhir.body.resourceType).toBe('Bundle');

    // 7. Approved encounter CANNOT be deleted (409 STALE_VERSION), while draft encounter CAN
    const delApproved = await request(app)
      .delete(`/api/v1/encounters/${encRes.body.id}`)
      .set('Authorization', `Bearer ${docToken}`);
    expect(delApproved.status).toBe(409);
    expect(delApproved.body.code).toBe('STALE_VERSION');

    const draftEnc = await request(app)
      .post(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/encounters`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ patientId: patientRes.body.id, encounterType: 'Draft Visit' });
    const delDraft = await request(app)
      .delete(`/api/v1/encounters/${draftEnc.body.id}`)
      .set('Authorization', `Bearer ${docToken}`);
    expect(delDraft.status).toBe(204);

    // 8. Audit endpoint includes events alias alongside logs
    const auditRes = await request(app)
      .get(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/audit-logs`)
      .set('Authorization', `Bearer ${adminToken}`);
    expect(auditRes.status).toBe(200);
    expect(Array.isArray(auditRes.body.logs)).toBe(true);
    expect(Array.isArray(auditRes.body.events)).toBe(true);
    expect(auditRes.body.events.length).toBe(auditRes.body.logs.length);
  });
});
