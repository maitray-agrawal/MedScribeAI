// @vitest-environment node
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../server/app';
import { loadConfig } from '../server/config';
import type { SOAPGeneratorAdapter } from '../server/adapters/aiAdapters';

describe('Workstream B Backend API Contract, Auth, RBAC, and Immutable Versioning', () => {
  let server: http.Server;
  let baseUrl: string;

  const mockSoapAdapter: SOAPGeneratorAdapter = {
    modelId: 'mock-clinical-soap',
    modelRevision: 'test-v1',
    async generate(input) {
      return {
        latencyMs: 5,
        soapNote: {
          subjective: {
            chief_complaint: 'Chest pain on exertion',
            history_of_present_illness: input.transcript || 'No transcript',
            current_medications: ['Metformin 1000mg'],
            allergies: ['Sulfa drug allergy'],
          },
          objective: {
            vital_signs: '148/92 mmHg, HR 94 bpm',
            physical_exam: 'Not performed/documented',
            labs_and_imaging: 'None reviewed',
          },
          assessment: {
            primary_diagnosis: 'Chest pain under evaluation',
            differential_diagnoses: ['Angina', 'Musculoskeletal pain'],
            clinical_summary: 'Patient presents with chest pain on exertion.',
          },
          plan: {
            prescriptions: [
              {
                medication: 'Paracetamol',
                dosage: '650mg',
                frequency: 'three times daily',
                instructions: 'After food',
              },
            ],
            diagnostic_tests_ordered: ['ECG'],
            patient_education: 'Return immediately if pain worsens',
            follow_up: '24 hours',
          },
          billing_suggestions: {
            icd_10_codes: [{ code: 'R07.9', description: 'Chest pain, unspecified', confidence: 'Medium' }],
            cpt_codes: [{ code: '99213', description: 'Outpatient visit', rationale: 'Low-mod complexity' }],
          },
          meta: { uncertainty_flagged: true, time_saved_estimate_minutes: 0 },
        },
      };
    },
  };

  beforeAll(async () => {
    const config = loadConfig({ authSecret: 'test-signing-secret-32-chars-minimum', geminiApiKey: '' });
    const { app } = createApp({ config, soapAdapter: mockSoapAdapter });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => resolve());
    });
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  async function loginAs(email: string, password: string): Promise<string> {
    const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { accessToken: string };
    return body.accessToken;
  }

  it('preserves /api/health and validates /api/medscribe/generate without leaking internal errors', async () => {
    const h = await fetch(`${baseUrl}/api/health`);
    expect(h.status).toBe(200);
    expect(await h.json()).toEqual({ status: 'ok', app: 'MedScribe Lite' });

    const bad = await fetch(`${baseUrl}/api/medscribe/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(bad.status).toBe(400);
    const badJson = (await bad.json()) as { code: string; validationErrors?: unknown[] };
    expect(badJson.code).toBe('VALIDATION_ERROR');
  });

  it('enforces 401 unauthenticated, server-side 5-role RBAC 403, and clinic tenant isolation', async () => {
    const unauth = await fetch(`${baseUrl}/api/v1/clinics/clinic_alpha/patients`);
    expect(unauth.status).toBe(401);

    const recToken = await loginAs('receptionist@medscribe.local', 'Reception123!');
    const docAlphaToken = await loginAs('doctor@medscribe.local', 'DoctorPass123!');
    const docBetaToken = await loginAs('doctor.beta@medscribe.local', 'DoctorBeta123!');

    // Receptionist can register a patient
    const patRes = await fetch(`${baseUrl}/api/v1/clinics/clinic_alpha/patients`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${recToken}` },
      body: JSON.stringify({ fullName: 'Asha Synthetic', dobOrAge: '42', sex: 'Female', knownAllergies: 'Sulfa' }),
    });
    expect(patRes.status).toBe(201);
    const { patient } = (await patRes.json()) as { patient: { id: string } };

    // Doctor from clinic_beta CANNOT read clinic_alpha patient (tenant isolation)
    const crossTenant = await fetch(`${baseUrl}/api/v1/patients/${patient.id}`, {
      headers: { Authorization: `Bearer ${docBetaToken}` },
    });
    expect(crossTenant.status).toBe(403);

    // Receptionist creates encounter
    const encRes = await fetch(`${baseUrl}/api/v1/clinics/clinic_alpha/encounters`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${recToken}` },
      body: JSON.stringify({ patientId: patient.id, encounterType: 'Outpatient' }),
    });
    expect(encRes.status).toBe(201);
    const { encounter } = (await encRes.json()) as { encounter: { id: string } };

    // Receptionist CANNOT generate SOAP draft
    const recGen = await fetch(`${baseUrl}/api/v1/encounters/${encounter.id}/generate-draft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${recToken}` },
      body: JSON.stringify({}),
    });
    expect(recGen.status).toBe(403);

    // Save manual transcript & doctor generates draft
    const trRes = await fetch(`${baseUrl}/api/v1/encounters/${encounter.id}/transcribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${docAlphaToken}` },
      body: JSON.stringify({
        sourceType: 'manual',
        rawText: 'Patient reports chest pain on exertion; BP 148/92 mmHg; Continue Metformin 1000mg; Prescribe Paracetamol 650mg.',
      }),
    });
    expect(trRes.status).toBe(201);

    const draftRes = await fetch(`${baseUrl}/api/v1/encounters/${encounter.id}/generate-draft`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${docAlphaToken}` },
      body: JSON.stringify({}),
    });
    expect(draftRes.status).toBe(201);
    const draftBody = (await draftRes.json()) as {
      version: { id: string; status: string; versionNumber: number };
      evidenceSpans: unknown[];
      billingSuggestions: Array<{ label: string }>;
    };
    expect(draftBody.version.status).toBe('ai_draft');
    expect(draftBody.evidenceSpans.length).toBeGreaterThan(0);
    expect(draftBody.billingSuggestions[0].label).toContain('Verify before billing');

    // Unapproved version CANNOT be exported to FHIR (409)
    const unapprovedFhir = await fetch(
      `${baseUrl}/api/v1/encounters/${encounter.id}/versions/${draftBody.version.id}/fhir`,
      { headers: { Authorization: `Bearer ${docAlphaToken}` } }
    );
    expect(unapprovedFhir.status).toBe(409);

    // Receptionist CANNOT approve note (403)
    const recApprove = await fetch(`${baseUrl}/api/v1/encounters/${encounter.id}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${recToken}` },
      body: JSON.stringify({ versionId: draftBody.version.id }),
    });
    expect(recApprove.status).toBe(403);

    // Doctor approves -> gets immutable SHA-256 content hash
    const approveRes = await fetch(`${baseUrl}/api/v1/encounters/${encounter.id}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${docAlphaToken}` },
      body: JSON.stringify({ versionId: draftBody.version.id }),
    });
    expect(approveRes.status).toBe(200);
    const { version: approved } = (await approveRes.json()) as {
      version: { id: string; status: string; contentSha256: string };
    };
    expect(approved.status).toBe('approved');
    expect(approved.contentSha256).toMatch(/^[a-f0-9]{64}$/);

    // Direct mutation on approved version returns 409 Conflict
    const patchApproved = await fetch(
      `${baseUrl}/api/v1/encounters/${encounter.id}/versions/${approved.id}`,
      {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${docAlphaToken}` },
        body: JSON.stringify({}),
      }
    );
    expect(patchApproved.status).toBe(409);

    // Approved version CAN be exported to FHIR R4 cleanly WITHOUT 'for undefined.'
    const fhirRes = await fetch(
      `${baseUrl}/api/v1/encounters/${encounter.id}/versions/${approved.id}/fhir`,
      { headers: { Authorization: `Bearer ${docAlphaToken}` } }
    );
    expect(fhirRes.status).toBe(200);
    const fhirText = await fhirRes.text();
    expect(fhirText).not.toContain('undefined');
    expect(fhirText).toContain('"status":"final"');

    // Editing after approval creates v2 draft while keeping v1 immutable
    const editRes = await fetch(`${baseUrl}/api/v1/encounters/${encounter.id}/draft`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${docAlphaToken}` },
      body: JSON.stringify({
        soapNote: {
          subjective: {
            chief_complaint: 'Chest pain updated',
            history_of_present_illness: 'Updated HPI',
            current_medications: [],
            allergies: ['Sulfa'],
          },
          objective: { vital_signs: '148/92 mmHg', physical_exam: 'Not performed', labs_and_imaging: 'None' },
          assessment: { primary_diagnosis: 'Chest pain', differential_diagnoses: [], clinical_summary: 'Updated' },
          plan: { prescriptions: [], diagnostic_tests_ordered: [], patient_education: 'Rest', follow_up: '24h' },
        },
      }),
    });
    expect(editRes.status).toBe(200);
    const editBody = (await editRes.json()) as { createdNewVersion: boolean; version: { versionNumber: number; status: string } };
    expect(editBody.createdNewVersion).toBe(true);
    expect(editBody.version.versionNumber).toBe(2);
    expect(editBody.version.status).toBe('draft');

    // Audit trail captures clinical workflow actions
    const auditRes = await fetch(`${baseUrl}/api/v1/clinics/clinic_alpha/audit-logs`, {
      headers: { Authorization: `Bearer ${docAlphaToken}` },
    });
    expect(auditRes.status).toBe(200);
    const auditBody = (await auditRes.json()) as { auditLogs: Array<{ action: string }> };
    const actions = auditBody.auditLogs.map((a) => a.action);
    expect(actions).toContain('soap.approve');
    expect(actions).toContain('fhir.export');
  });
});
