// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import {
  buildApprovedFhirR4Bundle,
  escapeXhtml,
  validateFhirR4Bundle,
} from '../services/fhirExport';
import { createTestHarness, DEFAULT_CLINIC_ID, OTHER_CLINIC_ID } from './testHelpers';

describe('Ticket B5: Deterministic FHIR R4 Export, Validator Output & E2E Smoke Suite (Synthetic Data)', () => {
  it('escapes XHTML cleanly, omits missing rx.duration, keeps MedicationRequest draft unless ordered, uses deterministic IDs, and passes R4 validator', async () => {
    const { app, store, users } = createTestHarness();
    const docLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'doctor@medscribe.test', password: 'Password123!' });
    const docToken = docLogin.body.token as string;

    const patRes = await request(app)
      .post(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/patients`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ fullName: 'Synthetic FHIR Patient', dobOrAge: '38', sex: 'Female' });

    const encRes = await request(app)
      .post(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/encounters`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ patientId: patRes.body.id });

    await request(app)
      .post(`/api/v1/encounters/${encRes.body.id}/transcribe`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ manualText: 'Patient reports <script>alert(1)</script> & sore throat.' });

    const draftRes = await request(app)
      .post(`/api/v1/encounters/${encRes.body.id}/generate-draft`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({});
    const v1 = draftRes.body.version;

    // Edit draft to inject XSS attempt & omit duration on prescription
    const edited = await request(app)
      .patch(`/api/v1/encounters/${encRes.body.id}/versions/${v1.id}`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({
        soapNote: {
          subjective: {
            chief_complaint: 'Sore throat <script>alert("xss")</script> & fever',
            history_of_present_illness: 'Symptoms for 2 days & mild chills.',
            current_medications: [],
            allergies: ['NKDA'],
          },
          objective: {
            vital_signs: 'Temp 38.1 C',
            physical_exam: 'Pharyngeal erythema',
            labs_and_imaging: 'None',
          },
          assessment: {
            primary_diagnosis: 'Acute pharyngitis',
            differential_diagnoses: [],
            clinical_summary: 'Likely viral pharyngitis.',
          },
          plan: {
            prescriptions: [
              {
                medication: 'Paracetamol',
                dosage: '500mg',
                frequency: 'every 8 hours',
                // duration intentionally omitted!
                instructions: 'Take with water',
              },
            ],
            diagnostic_tests_ordered: [],
            patient_education: 'Hydrate well.',
            follow_up: 'Return if worsening.',
          },
          billing_suggestions: {
            icd_10_codes: [
              { code: 'J02.9', description: 'Acute pharyngitis, unspecified', confidence: 'Medium' },
            ],
            cpt_codes: [],
          },
        },
        billingSuggestions: [
          {
            codeSystem: 'ICD-10',
            code: 'J02.9',
            description: 'Acute pharyngitis, unspecified',
            isConfirmedByDoctor: false,
          },
        ],
      });

    // Blocked draft export returns 409 NOT_APPROVED
    const blockedExport = await request(app)
      .get(`/api/v1/encounters/${encRes.body.id}/versions/${v1.id}/fhir`)
      .set('Authorization', `Bearer ${docToken}`);
    expect(blockedExport.status).toBe(409);
    expect(blockedExport.body.code).toBe('NOT_APPROVED');

    // Approve v1
    const approved = await request(app)
      .post(`/api/v1/encounters/${encRes.body.id}/approve`)
      .set('Authorization', `Bearer ${docToken}`)
      .send({ noteVersionId: v1.id, contentHash: edited.body.contentSha256 });
    expect(approved.status).toBe(200);

    // Export approved v1 twice -> verify deterministic IDs
    const exp1 = await request(app)
      .get(`/api/v1/encounters/${encRes.body.id}/versions/${v1.id}/fhir`)
      .set('Authorization', `Bearer ${docToken}`);
    const exp2 = await request(app)
      .get(`/api/v1/encounters/${encRes.body.id}/versions/${v1.id}/fhir`)
      .set('Authorization', `Bearer ${docToken}`);

    expect(exp1.status).toBe(200);
    expect(exp1.body.id).toBe(exp2.body.id);
    expect(exp1.body.entry.map((e: { fullUrl: string }) => e.fullUrl)).toEqual(
      exp2.body.entry.map((e: { fullUrl: string }) => e.fullUrl)
    );

    // Check MedicationRequest is NOT active when not explicitly ordered & omits "for undefined."
    const medReq = exp1.body.entry.find(
      (e: { resource: { resourceType: string } }) => e.resource.resourceType === 'MedicationRequest'
    ).resource;
    expect(medReq.status).toBe('draft');
    expect(medReq.intent).toBe('proposal');
    expect(medReq.dosageInstruction[0].text).toBe('500mg every 8 hours. Take with water');
    expect(medReq.dosageInstruction[0].text).not.toContain('undefined');

    // Check Condition is unconfirmed
    const cond = exp1.body.entry.find(
      (e: { resource: { resourceType: string } }) => e.resource.resourceType === 'Condition'
    ).resource;
    expect(cond.verificationStatus.coding[0].code).toBe('unconfirmed');

    // Check XHTML escaping on Composition
    const comp = exp1.body.entry.find(
      (e: { resource: { resourceType: string } }) => e.resource.resourceType === 'Composition'
    ).resource;
    expect(comp.section[0].text.div).not.toContain('<script>');
    expect(comp.section[0].text.div).toContain('&lt;script&gt;');
    expect(escapeXhtml('a & b < c')).toBe('a &amp; b &lt; c');

    // Run FHIR R4 validator and log output to test log
    const validation = validateFhirR4Bundle(exp1.body);
    console.info('[FHIR R4 Validator]', JSON.stringify(validation));
    expect(validation.valid).toBe(true);
    expect(validation.errors).toEqual([]);

    // Verify MedicationRequest becomes active ONLY when explicitly ordered by doctor
    const encounterRecord = await store.getEncounter(encRes.body.id);
    const versionRecord = await store.getNoteVersion(v1.id);
    const patientRecord = await store.getPatient(patRes.body.id);
    const clinicRecord = await store.getClinic(DEFAULT_CLINIC_ID);
    const orderedBundle = buildApprovedFhirR4Bundle({
      encounter: encounterRecord!,
      version: versionRecord!,
      patient: patientRecord,
      clinic: clinicRecord,
      billingSuggestions: await store.getBillingSuggestions(v1.id),
      doctorOrderedMedications: ['Paracetamol'],
    });
    const orderedMed = orderedBundle.entry.find(
      (e) => e.resource.resourceType === 'MedicationRequest'
    )!.resource;
    expect(orderedMed.status).toBe('active');
    expect(orderedMed.intent).toBe('order');
    expect(validateFhirR4Bundle(orderedBundle).valid).toBe(true);
    expect(users.doctor.id).toBeTruthy();
  });

  it('executes full deployment smoke test: auth, manual transcript, audio ASR, draft, edit, approve, blocked/approved export, tenant isolation, and render.yaml check', async () => {
    const rawTranscript = 'Synthetic patient has cough for 3 days. Temp 38.2 C.';
    const { app } = createTestHarness({
      asrAdapter: {
        transcribe: async () => ({
          rawText: rawTranscript,
          detectedLanguage: 'en',
          modelId: 'faster-whisper-small',
          latencyMs: 25,
        }),
      },
      v1DraftGenerator: {
        generateV1GroundedDraft: async ({ transcriptVersionId }) => {
          const q1 = 'cough for 3 days';
          const q2 = 'Temp 38.2 C';
          return {
            soapDraft: {
              subjective: {
                chief_complaint: 'Cough for 3 days',
                history_of_present_illness: null,
                review_of_systems: null,
                current_medications: [],
                allergies: [],
                family_history: [],
              },
              objective: {
                vital_signs: 'Temp 38.2 C',
                physical_exam: null,
                labs_and_imaging: null,
              },
              assessment: {
                primary_diagnosis: null,
                differential_diagnoses: [],
                clinical_summary: null,
              },
              plan: {
                prescriptions: [],
                diagnostic_tests_ordered: [],
                patient_education: null,
                follow_up: null,
              },
              missing_information: [],
            },
            facts: [
              {
                field_path: 'subjective.chief_complaint',
                value: 'Cough for 3 days',
                polarity: 'present',
                temporality: 'current',
                experiencer: 'patient',
                provenance: 'ai_extracted',
                evidence: {
                  transcript_version_id: transcriptVersionId,
                  quote: q1,
                  start_offset: rawTranscript.indexOf(q1),
                  end_offset: rawTranscript.indexOf(q1) + q1.length,
                },
              },
              {
                field_path: 'objective.vital_signs',
                value: 'Temp 38.2 C',
                polarity: 'present',
                temporality: 'current',
                experiencer: 'patient',
                provenance: 'ai_extracted',
                evidence: {
                  transcript_version_id: transcriptVersionId,
                  quote: q2,
                  start_offset: rawTranscript.indexOf(q2),
                  end_offset: rawTranscript.indexOf(q2) + q2.length,
                },
              },
            ],
            modelId: 'smoke-v1-model',
            promptVersion: 'v1',
            latencyMs: 5,
          };
        },
      },
    });

    // 1. Auth
    const login = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'doctor@medscribe.test', password: 'Password123!' });
    expect(login.status).toBe(200);
    const token = login.body.token as string;

    const otherLogin = await request(app)
      .post('/api/v1/auth/login')
      .send({ email: 'otherdoc@medscribe.test', password: 'Password123!' });
    const otherToken = otherLogin.body.token as string;

    // 2. Patient + Encounter
    const pat = await request(app)
      .post(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/patients`)
      .set('Authorization', `Bearer ${token}`)
      .send({ fullName: 'Smoke Patient', dobOrAge: '31' });
    const enc = await request(app)
      .post(`/api/v1/clinics/${DEFAULT_CLINIC_ID}/encounters`)
      .set('Authorization', `Bearer ${token}`)
      .send({ patientId: pat.body.id });

    // 3. Manual transcript
    const manualTr = await request(app)
      .post(`/api/v1/encounters/${enc.body.id}/transcribe`)
      .set('Authorization', `Bearer ${token}`)
      .send({ manualText: 'Initial manual intake note.' });
    expect(manualTr.status).toBe(201);

    // 4. Audio upload URL + ASR transcript
    const upload = await request(app)
      .post(`/api/v1/encounters/${enc.body.id}/audio/upload-url`)
      .set('Authorization', `Bearer ${token}`)
      .send({ mimeType: 'audio/wav', sizeBytes: 4096 });
    expect(upload.status).toBe(201);

    const asrTr = await request(app)
      .post(`/api/v1/encounters/${enc.body.id}/transcribe`)
      .set('Authorization', `Bearer ${token}`)
      .send({ audioAssetId: upload.body.audioAssetId });
    expect(asrTr.status).toBe(201);
    expect(asrTr.body.sourceType).toBe('asr');

    // 5. Draft
    const draft = await request(app)
      .post(`/api/v1/encounters/${enc.body.id}/draft`)
      .set('Authorization', `Bearer ${token}`)
      .send({ transcriptVersionId: asrTr.body.id });
    expect(draft.status).toBe(201);
    const v1 = draft.body.version;

    // 6. Edit
    const patch = await request(app)
      .patch(`/api/v1/encounters/${enc.body.id}/versions/${v1.id}`)
      .set('Authorization', `Bearer ${token}`)
      .send({
        expectedContentHash: v1.contentSha256,
        soapNote: {
          ...v1.soapPayload,
          plan: {
            ...v1.soapPayload.plan,
            follow_up: 'Follow up in 3 days',
          },
        },
      });
    expect(patch.status).toBe(200);

    // 7. Blocked draft export
    const blocked = await request(app)
      .get(`/api/v1/encounters/${enc.body.id}/versions/${v1.id}/fhir`)
      .set('Authorization', `Bearer ${token}`);
    expect(blocked.status).toBe(409);
    expect(blocked.body.code).toBe('NOT_APPROVED');

    // 8. Approve & Approved export
    const approved = await request(app)
      .post(`/api/v1/encounters/${enc.body.id}/approve`)
      .set('Authorization', `Bearer ${token}`)
      .send({ noteVersionId: v1.id, contentHash: patch.body.contentSha256 });
    expect(approved.status).toBe(200);

    const exported = await request(app)
      .get(`/api/v1/encounters/${enc.body.id}/versions/${v1.id}/fhir`)
      .set('Authorization', `Bearer ${token}`);
    expect(exported.status).toBe(200);
    expect(validateFhirR4Bundle(exported.body).valid).toBe(true);

    // 9. Tenant isolation
    const crossTenant = await request(app)
      .get(`/api/v1/encounters/${enc.body.id}`)
      .set('Authorization', `Bearer ${otherToken}`);
    expect(crossTenant.status).toBe(403);

    const crossClinic = await request(app)
      .get(`/api/v1/clinics/${OTHER_CLINIC_ID}/patients`)
      .set('Authorization', `Bearer ${token}`);
    expect(crossClinic.status).toBe(403);

    // 10. render.yaml config check (/api/health, production & staging, CORS Vercel domain)
    const renderYaml = fs.readFileSync(path.join(process.cwd(), 'render.yaml'), 'utf8');
    expect(renderYaml).toContain('healthCheckPath: /api/health');
    expect(renderYaml).toContain('medscribe-api');
    expect(renderYaml).toContain('medscribe-api-staging');
    expect(renderYaml).toContain('https://medscribe-ai.vercel.app');
    expect(renderYaml).toContain('DATABASE_URL_DIRECT');
  });
});
