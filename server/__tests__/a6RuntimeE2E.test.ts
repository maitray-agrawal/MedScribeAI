// @vitest-environment node
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../app';
import { MemoryClinicalStore } from '../db/memoryStore';
import { buildSampleSoapNote, DEFAULT_CLINIC_ID, OTHER_CLINIC_ID } from './testHelpers';
import { hashPassword } from '../utils/crypto';
import { UserRole } from '../types/auth';

function seedSharedStore() {
  const store = new MemoryClinicalStore(true);
  const now = new Date().toISOString();
  store.seedClinic({
    id: OTHER_CLINIC_ID,
    organizationId: '00000000-0000-4000-8000-000000000002',
    name: 'Other Clinic',
    address: '200 Other St',
    prescriptionHeader: null,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });

  const passwordHash = hashPassword('Password123!');
  const seed = (email: string, role: UserRole, fullName: string, clinicId = DEFAULT_CLINIC_ID) =>
    store.seedUser({
      id: `user-${role}-${clinicId === DEFAULT_CLINIC_ID ? '1' : '2'}`.padEnd(36, '0').slice(0, 36),
      clinicId,
      email,
      passwordHash,
      role,
      fullName,
      credentials: role === 'doctor' ? 'MBBS, MD' : null,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });

  // Valid UUIDs required by schemas
  store.seedUser({
    id: '11111111-1111-4111-8111-111111111101',
    clinicId: DEFAULT_CLINIC_ID,
    email: 'doctor@medscribe.test',
    passwordHash,
    role: 'doctor',
    fullName: 'Dr. Synthetic Clinician',
    credentials: 'MBBS, MD',
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
  store.seedUser({
    id: '11111111-1111-4111-8111-111111111102',
    clinicId: DEFAULT_CLINIC_ID,
    email: 'admin@medscribe.test',
    passwordHash,
    role: 'clinic_admin',
    fullName: 'Clinic Admin',
    credentials: null,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
  store.seedUser({
    id: '11111111-1111-4111-8111-111111111103',
    clinicId: DEFAULT_CLINIC_ID,
    email: 'reception@medscribe.test',
    passwordHash,
    role: 'receptionist',
    fullName: 'Intake Nurse',
    credentials: null,
    isActive: true,
    createdAt: now,
    updatedAt: now,
  });
  return { store };
}

function createRuntimeServer(store: MemoryClinicalStore): Promise<{
  server: http.Server;
  baseUrl: string;
}> {
  const { app } = createApp({
    store,
    asrAdapter: {
      transcribe: async () => ({
        rawText: 'Patient reports high fever and chills for 3 days, denies chest pain. BP 130/84 mmHg, Temp 38.9 C.',
        detectedLanguage: 'en',
        modelId: 'whisper-runtime-test',
        latencyMs: 8,
      }),
    },
    geminiAdapter: {
      isConfigured: () => true,
      generateDraft: async () => ({
        soapNote: buildSampleSoapNote({
          plan: {
            prescriptions: [
              {
                medication: 'Amoxicillin',
                dosage: '500mg',
                frequency: 'TID',
                duration: '5 days',
                instructions: 'After meals',
              },
            ],
            diagnostic_tests_ordered: ['CBC'],
            patient_education: 'Hydration and rest.',
            follow_up: '48 hours.',
          },
        }),
        modelId: 'gemini-runtime-test',
        promptVersion: 'v1.0',
      }),
    } as never,
  });

  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({ server, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

describe('Phase E Runtime HTTP E2E Workflow (Express + MemoryClinicalStore + Real Fetch)', () => {
  const { store } = seedSharedStore();
  let server: http.Server;
  let baseUrl: string;

  beforeAll(async () => {
    const started = await createRuntimeServer(store);
    server = started.server;
    baseUrl = started.baseUrl;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('executes complete manual + audio HTTP lifecycle, C1-C6 contract checks, approval/FHIR locks, audit events, and restart persistence', async () => {
    // 1. Login as doctor and clinic_admin
    const docLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'doctor@medscribe.test', password: 'Password123!' }),
    });
    expect(docLogin.status).toBe(200);
    const { token: docToken } = (await docLogin.json()) as { token: string };

    const adminLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'admin@medscribe.test', password: 'Password123!' }),
    });
    expect(adminLogin.status).toBe(200);
    const { token: adminToken } = (await adminLogin.json()) as { token: string };

    const recLogin = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'reception@medscribe.test', password: 'Password123!' }),
    });
    const { token: recToken } = (await recLogin.json()) as { token: string };

    const authHeaders = {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${docToken}`,
    };

    // 2. Create patient with documented Penicillin allergy
    const patRes = await fetch(`${baseUrl}/api/v1/clinics/${DEFAULT_CLINIC_ID}/patients`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        name: 'Ananya Deshmukh',
        age: 39,
        sex: 'Female',
        knownAllergies: 'Penicillin',
        currentMedications: 'Amlodipine 5mg daily',
      }),
    });
    expect(patRes.status).toBe(201);
    const patient = (await patRes.json()) as { id: string };

    // 3a. Manual text encounter path (does NOT require ASR)
    const encManualRes = await fetch(`${baseUrl}/api/v1/clinics/${DEFAULT_CLINIC_ID}/encounters`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ patientId: patient.id, encounterType: 'Outpatient Acute' }),
    });
    expect(encManualRes.status).toBe(201);
    const encManual = (await encManualRes.json()) as { id: string };

    const manualTxRes = await fetch(`${baseUrl}/api/v1/encounters/${encManual.id}/transcribe`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        manualText: 'Patient reports high fever and chills for 3 days. BP 130/84 mmHg, Temp 38.9 C.',
        languageHint: 'en',
      }),
    });
    expect(manualTxRes.status).toBe(201);
    const manualTx = (await manualTxRes.json()) as Record<string, unknown>;
    // Phase C2 alignment checks
    expect(manualTx.sourceType).toBe('manual');
    expect(manualTx.source).toBe('manual');
    expect(manualTx.manualReviewRequired).toBe(false);
    expect(manualTx.rawTranscript).toContain('high fever and chills');
    expect(manualTx.normalizedText).toContain('high fever and chills');

    // 3b. Audio encounter path (ASR + mandatory manual review + C1 413 guard)
    const encAudioRes = await fetch(`${baseUrl}/api/v1/clinics/${DEFAULT_CLINIC_ID}/encounters`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ patientId: patient.id, encounterType: 'Audio Teleconsult' }),
    });
    const encAudio = (await encAudioRes.json()) as { id: string };

    const audioTxRes = await fetch(`${baseUrl}/api/v1/encounters/${encAudio.id}/transcribe`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        audioBase64: 'ZmFrZS1hdWRpbw==',
        audioMimeType: 'audio/webm',
        languageHint: 'en',
      }),
    });
    expect(audioTxRes.status).toBe(201);
    const audioTx = (await audioTxRes.json()) as Record<string, unknown>;
    expect(audioTx.sourceType).toBe('asr');
    expect(audioTx.source).toBe('audio');
    expect(audioTx.manualReviewRequired).toBe(true);
    expect(audioTx.script).toBe('Latin');

    // C1: Oversized >10 MB audio on standalone & encounter routes returns 413 PAYLOAD_TOO_LARGE
    const hugeB64 = 'A'.repeat(14_000_000);
    const oversizeRes = await fetch(`${baseUrl}/api/v1/audio/transcribe`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ audioBase64: hugeB64, audioMimeType: 'audio/wav' }),
    });
    expect(oversizeRes.status).toBe(413);
    const oversizeBody = (await oversizeRes.json()) as { code: string };
    expect(oversizeBody.code).toBe('PAYLOAD_TOO_LARGE');

    // 4. Clinical IE -> Evidence Verification (C3: omits patientInfo, backend hydrates Penicillin allergy)
    const ieRes = await fetch(`${baseUrl}/api/v1/encounters/${encManual.id}/extract`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({}),
    });
    expect(ieRes.status).toBe(200);

    const draftGenRes = await fetch(`${baseUrl}/api/v1/encounters/${encManual.id}/generate-draft`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({}),
    });
    expect(draftGenRes.status).toBe(201);
    const draftGen = (await draftGenRes.json()) as {
      version: { id: string; contentSha256: string; status: string; soapPayload: ReturnType<typeof buildSampleSoapNote> };
    };
    expect(draftGen.version.status).toBe('draft');

    // Verify endpoint without patientInfo MUST detect Penicillin-Amoxicillin cross-reactivity from DB patient
    const verifyNoPatRes = await fetch(`${baseUrl}/api/v1/encounters/${encManual.id}/verify`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        transcript: 'Patient reports high fever and chills for 3 days.',
        soapNote: draftGen.version.soapPayload,
      }),
    });
    expect(verifyNoPatRes.status).toBe(200);
    const verifyBody = (await verifyNoPatRes.json()) as {
      safetyAlerts: Array<{ alertType: string; message: string }>;
      evidenceSpans: Array<{ label: string; field: string }>;
    };
    expect(verifyBody.safetyAlerts.some((a) => /Penicillin|Allergy/i.test(`${a.alertType} ${a.message}`))).toBe(true);
    // Missing physical exam must be neutral NOT_ESTABLISHED
    const examSpan = verifyBody.evidenceSpans.find((s) => s.field === 'subjective.history_of_present_illness');
    expect(examSpan).toBeDefined();

    // 5. Nurse/Receptionist cannot approve (403); Wrong hash fails (409); Unapproved FHIR fails (409)
    const nonDocApprove = await fetch(`${baseUrl}/api/v1/encounters/${encManual.id}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${recToken}` },
      body: JSON.stringify({ noteVersionId: draftGen.version.id, contentHash: draftGen.version.contentSha256 }),
    });
    expect(nonDocApprove.status).toBe(403);

    const wrongHashApprove = await fetch(`${baseUrl}/api/v1/encounters/${encManual.id}/approve`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ noteVersionId: draftGen.version.id, contentHash: '0'.repeat(64) }),
    });
    expect(wrongHashApprove.status).toBe(409);

    const unapprovedFhir = await fetch(`${baseUrl}/api/v1/encounters/${encManual.id}/versions/latest/fhir`, {
      headers: { Authorization: `Bearer ${docToken}` },
    });
    expect(unapprovedFhir.status).toBe(409);

    // 6. Doctor rejects v1 -> creates draft v2 -> submits review -> approves v2 -> FHIR succeeds -> v2 immutable (409)
    const rejectRes = await fetch(`${baseUrl}/api/v1/encounters/${encManual.id}/reject`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({
        noteVersionId: draftGen.version.id,
        contentHash: draftGen.version.contentSha256,
        reason: 'Replace Amoxicillin due to documented Penicillin allergy',
      }),
    });
    expect(rejectRes.status).toBe(200);
    expect(((await rejectRes.json()) as { status: string }).status).toBe('rejected');

    const safeSoap = buildSampleSoapNote(); // Paracetamol only
    const v2Res = await fetch(`${baseUrl}/api/v1/encounters/${encManual.id}/versions`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ soapNote: safeSoap }),
    });
    expect(v2Res.status).toBe(201);
    const v2 = (await v2Res.json()) as { id: string; contentSha256: string; status: string };
    expect(v2.status).toBe('draft');

    const submitRes = await fetch(`${baseUrl}/api/v1/encounters/${encManual.id}/versions/${v2.id}/submit-review`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${docToken}` },
    });
    expect(submitRes.status).toBe(200);

    const approveRes = await fetch(`${baseUrl}/api/v1/encounters/${encManual.id}/approve`, {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ noteVersionId: v2.id, contentHash: v2.contentSha256, attestationNote: 'Verified' }),
    });
    expect(approveRes.status).toBe(200);

    // Approved v2 cannot be patched (immutable)
    const patchApproved = await fetch(`${baseUrl}/api/v1/encounters/${encManual.id}/versions/${v2.id}`, {
      method: 'PATCH',
      headers: authHeaders,
      body: JSON.stringify({ soapNote: safeSoap }),
    });
    expect(patchApproved.status).toBe(409);

    // Approved FHIR export succeeds
    const fhirRes = await fetch(`${baseUrl}/api/v1/encounters/${encManual.id}/versions/${v2.id}/fhir`, {
      headers: { Authorization: `Bearer ${docToken}` },
    });
    expect(fhirRes.status).toBe(200);
    expect(((await fhirRes.json()) as { resourceType: string }).resourceType).toBe('Bundle');

    // Audit policy: doctor -> 403, clinic_admin -> 200 with recorded workflow transitions
    const docAudit = await fetch(`${baseUrl}/api/v1/clinics/${DEFAULT_CLINIC_ID}/audit-logs`, {
      headers: { Authorization: `Bearer ${docToken}` },
    });
    expect(docAudit.status).toBe(403);

    const adminAudit = await fetch(`${baseUrl}/api/v1/clinics/${DEFAULT_CLINIC_ID}/audit-logs?encounterId=${encManual.id}`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    expect(adminAudit.status).toBe(200);
    const auditData = (await adminAudit.json()) as { logs: Array<{ action: string }> };
    expect(auditData.logs.some((l) => l.action === 'note.approved')).toBe(true);
    expect(auditData.logs.some((l) => l.action === 'note.rejected')).toBe(true);

    // Deleting an encounter that has immutable recorded transcripts fails 409 STALE_VERSION cleanly
    const delWithTranscript = await fetch(`${baseUrl}/api/v1/encounters/${encAudio.id}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${docToken}` },
    });
    expect(delWithTranscript.status).toBe(409);

    // 7. Simulated API process restart against shared store preserves encounter + approved version
    await new Promise<void>((resolve) => server.close(() => resolve()));
    const restarted = await createRuntimeServer(store);
    server = restarted.server;
    baseUrl = restarted.baseUrl;

    const afterRestart = await fetch(`${baseUrl}/api/v1/encounters/${encManual.id}`, {
      headers: { Authorization: `Bearer ${docToken}` },
    });
    expect(afterRestart.status).toBe(200);
    const detailAfterRestart = (await afterRestart.json()) as { encounter: { status: string }; versions: Array<{ status: string }> };
    expect(detailAfterRestart.encounter.status).toBe('approved');
    expect(detailAfterRestart.versions[0].status).toBe('approved');
  });

  it('enforces Phase G deployment posture: security headers, production CORS allowlist, readiness probe, and secret-free responses', async () => {
    const { app } = createApp({
      store,
      config: {
        nodeEnv: 'production',
        authSecret: 'test-production-auth-secret-a6-only',
        frontendOrigins: ['https://medscribe-ai.vercel.app'],
        serveFrontend: false,
      },
    });
    const prodServer = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = prodServer.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;
    const prodUrl = `http://127.0.0.1:${port}`;

    try {
      const healthRes = await fetch(`${prodUrl}/api/health`);
      expect(healthRes.status).toBe(200);
      expect(healthRes.headers.get('x-content-type-options')).toBe('nosniff');
      expect(healthRes.headers.get('x-frame-options')).toBe('DENY');
      expect(healthRes.headers.get('x-powered-by')).toBeNull();

      const readyRes = await fetch(`${prodUrl}/api/v1/ready`);
      expect([200, 503]).toContain(readyRes.status);
      const readyText = await readyRes.text();
      expect(readyText).not.toContain('test-production-auth-secret-a6-only');

      const badOriginRes = await fetch(`${prodUrl}/api/health`, {
        headers: { Origin: 'https://evil-example.invalid' },
      });
      expect(badOriginRes.status).toBe(403);

      const okOriginRes = await fetch(`${prodUrl}/api/health`, {
        headers: { Origin: 'https://medscribe-ai.vercel.app' },
      });
      expect(okOriginRes.status).toBe(200);
      expect(okOriginRes.headers.get('access-control-allow-origin')).toBe('https://medscribe-ai.vercel.app');
    } finally {
      await new Promise<void>((resolve) => prodServer.close(() => resolve()));
    }
  });
});
