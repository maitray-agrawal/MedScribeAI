// @vitest-environment node
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createTestHarness, DEFAULT_CLINIC_ID } from './testHelpers';

describe('Clinical Workflow: Patients, Encounters, Transcription & AI Pipeline', () => {
  it('runs manual transcript bypass, flag-guarded LangID/postproc, IE -> candidate normalizer -> SOAP draft', async () => {
    const langSpy = vi.fn(async () => ({
      languageCode: 'en',
      confidence: 0.99,
      modelId: 'xlsr',
      latencyMs: 5,
      nonBlocking: true as const,
    }));
    const postprocSpy = vi.fn(async ({ rawText }: { rawText: string }) => ({
      postprocessedText: rawText.toUpperCase(),
      modelId: 'mt5',
      latencyMs: 5,
    }));

    const { app } = createTestHarness({
      langIdAdapter: { detect: langSpy },
      postprocessorAdapter: { postprocess: postprocSpy },
    });

    const docLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'doctor@medscribe.test', password: 'Password123!' });
    const docToken = docLogin.body.token as string;

    const patientRes = await request(app)
      .post(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/patients`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({
        fullName: 'Asha Devi',
        dobOrAge: '36',
        sex: 'Female',
        currentMedications: 'Amlodipine 5mg',
        knownAllergies: 'Penicillin',
      });
    expect(patientRes.status).toBe(201);

    const encRes = await request(app)
      .post(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/encounters`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ patientId: patientRes.body.id, encounterType: 'Acute Visit' });
    expect(encRes.status).toBe(201);
    expect(encRes.body.status).toBe('intake');

    // Issue presigned audio upload URL
    const uploadRes = await request(app)
      .post(`/api/v1/encounters/${encRes.body.id}/audio/upload-url`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ mimeType: 'audio/webm', sizeBytes: 102400 });
    expect(uploadRes.status).toBe(201);
    expect(uploadRes.body.uploadUrl).toContain(uploadRes.body.storageKey);

    // Manual transcript bypasses ASR; LangID and postproc are disabled by default
    const trRes = await request(app)
      .post(`/api/v1/encounters/${encRes.body.id}/transcribe`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({
        manualText:
          'Patient reports high fever and chills for 3 days. BP 130/84 mmHg, Temp 38.9 C. Patient denies cough. Prescribed Paracetamol 500mg every 8 hours as needed.',
      });
    expect(trRes.status).toBe(201);
    expect(trRes.body.sourceType).toBe('manual');
    expect(trRes.body.postprocessedText).toBeNull();
    expect(langSpy).not.toHaveBeenCalled();
    expect(postprocSpy).not.toHaveBeenCalled();

    // Generate draft
    const draftRes = await request(app)
      .post(`/api/v1/encounters/${encRes.body.id}/generate-draft`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ provider: 'gemini' });
    expect(draftRes.status).toBe(201);
    expect(draftRes.body.version.status).toBe('draft');
    expect(draftRes.body.verifyBeforeBilling).toBe(true);
    expect(
      draftRes.body.billingSuggestions.every((b: { isConfirmedByDoctor: boolean }) => b.isConfirmedByDoctor === false)
    ).toBe(true);
    expect(draftRes.body.evidenceSpans.length).toBeGreaterThan(0);
    expect(draftRes.body.verificationSummary.gatePassed).toBe(true);
  });

  it('treats optional Language ID as non-blocking even when enabled and failing (DEC-05)', async () => {
    const { app } = createTestHarness({
      config: { enableLangId: true },
      langIdAdapter: {
        detect: async () => {
          throw new Error('XLS-R worker down');
        },
      },
    });

    const docLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'doctor@medscribe.test', password: 'Password123!' });
    const token = docLogin.body.token as string;

    const p = await request(app)
      .post(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/patients`)
      .set('Authorization', `Bearer ${token}`)
      .send({ fullName: 'Rohan', dobOrAge: '29' });
    const enc = await request(app)
      .post(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/encounters`)
      .set('Authorization', `Bearer ${token}`)
      .send({ patientId: p.body.id });

    const tr = await request(app)
      .post(`/api/v1/encounters/${enc.body.id}/transcribe`)
      .set('Authorization', `Bearer ${token}`)
      .send({ manualText: 'Bukhar hai 2 din se.' });
    expect(tr.status).toBe(201);
    expect(tr.body.rawText).toBe('Bukhar hai 2 din se.');
  });
});
