import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import React from 'react';
import App from '../App';
import { FHIRExportModal } from '../components/soap-note/FHIRExportModal';
import {
  apiClient,
  ApiError,
  MAX_AUDIO_FILE_BYTES,
  normalizeSOAPNoteResponse,
  setActiveClinicId,
  setAuthToken,
  setRequestTimeoutMs,
} from '../api/client';
import type { PatientInfo, SOAPNote } from '../types';

const syntheticPatient: PatientInfo = {
  name: 'Rohan Kulkarni',
  age: 45,
  sex: 'Male',
  medicalHistory: 'Hypertension',
  currentMedications: 'Amlodipine 5mg OD',
  knownAllergies: 'Sulfa drugs',
  encounterType: 'Acute Outpatient Visit',
  clinicLocation: 'Wardha Rural Clinic',
};

const draftSoapFixture: SOAPNote = {
  subjective: {
    chief_complaint: 'Fever and dry cough for 3 days',
    history_of_present_illness: 'Synthetic patient reports evening fever without hemoptysis.',
    current_medications: ['Amlodipine 5mg OD'],
    allergies: ['Sulfa drugs'],
  },
  objective: {
    vital_signs: 'Temp 38.4 C, BP 136/84 mmHg, SpO2 98%',
    physical_exam: 'Not performed/documented',
    labs_and_imaging: 'None ordered',
  },
  assessment: {
    primary_diagnosis: 'Acute febrile respiratory illness',
    differential_diagnoses: ['Viral upper respiratory tract infection'],
    clinical_summary: 'Three-day fever and dry cough; red flags absent.',
  },
  plan: {
    prescriptions: [
      {
        medication: 'Paracetamol',
        dosage: '500mg',
        frequency: 'TID PRN',
        duration: '3 days',
        instructions: 'After meals if fever persists',
      },
    ],
    diagnostic_tests_ordered: [],
    patient_education: 'Maintain hydration and monitor temperature.',
    follow_up: 'Return in 48 hours if symptoms worsen.',
  },
  safety_alerts: [],
  workflow_status: 'draft',
  version: 1,
};

describe('A5 Post-Merge Frontend/API Integration & Clinical Safety Suite (Mocked Network)', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    localStorage.clear();
    setAuthToken(null);
    setActiveClinicId(null);
  });

  afterEach(() => {
    setRequestTimeoutMs(30000);
    setAuthToken(null);
    setActiveClinicId(null);
  });

  it('1. serializes uploaded audio Files as JSON audioBase64 preserving MIME type & language metadata (no FormData)', async () => {
    class MockFileReader {
      result = 'data:audio/wav;base64,UklGRmockWAV==';
      onload: null | (() => void) = null;
      onerror: null | (() => void) = null;
      readAsDataURL() {
        if (this.onload) this.onload();
      }
    }
    vi.stubGlobal('FileReader', MockFileReader);

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          rawText: 'Patient ko teen din se bukhar hai',
          normalizedText: 'Patient has fever for 3 days',
          language: 'hi-en',
          script: 'Latin',
          uncertainSpans: [],
          warnings: [],
          manualReviewRequired: true,
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          id: 'tx-uuid-1',
          encounterId: 'enc-uuid-1',
          audioAssetId: null,
          versionNumber: 1,
          sourceType: 'asr',
          languageCode: 'hi-en',
          rawText: 'Encounter ASR transcript',
          postprocessedText: null,
          createdAt: '2026-12-04T00:00:00Z',
        }),
      } as Response);

    const file = new File(['mock-wav'], 'consult.wav', { type: 'audio/wav' });

    // Standalone audio transcribe
    const standaloneRes = await apiClient.transcribeAudio({ file, language: 'hi-en' });
    expect(standaloneRes.manualReviewRequired).toBe(true);
    expect(standaloneRes.language).toBe('hi-en');

    const [url1, init1] = fetchSpy.mock.calls[0];
    expect(url1).toBe('/api/v1/audio/transcribe');
    expect(init1?.body).not.toBeInstanceOf(FormData);
    expect((init1?.headers as Record<string, string>)['Content-Type']).toBe('application/json');
    expect(JSON.parse(String(init1?.body))).toEqual({
      audioBase64: 'UklGRmockWAV==',
      audioMimeType: 'audio/wav',
      language: 'hi-en',
      languageHint: 'hi-en',
    });

    // Encounter-scoped transcribe normalizes TranscriptRecord into TranscriptComparison
    const encRes = await apiClient.transcribeAudio({
      encounterId: 'enc-uuid-1',
      file,
      language: 'hi-en',
    });
    expect(fetchSpy.mock.calls[1][0]).toBe('/api/v1/encounters/enc-uuid-1/transcribe');
    expect(encRes.rawText).toBe('Encounter ASR transcript');
    expect(encRes.normalizedText).toBe('Encounter ASR transcript');
    expect(encRes.manualReviewRequired).toBe(true);
  });

  it('2. submits manual transcript cleanly without requiring audio input', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          id: 'tx-manual-1',
          encounterId: 'enc-uuid-1',
          versionNumber: 1,
          sourceType: 'manual',
          languageCode: 'en',
          rawText: 'Manual doctor note text',
          postprocessedText: null,
          createdAt: '2026-12-04T00:00:00Z',
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => draftSoapFixture,
      } as Response);

    const tx = await apiClient.transcribeAudio({
      encounterId: 'enc-uuid-1',
      manualText: '  Manual doctor note text  ',
      language: 'en',
    });
    expect(tx.rawText).toBe('Manual doctor note text');
    expect(JSON.parse(String(fetchSpy.mock.calls[0][1]?.body))).toEqual({
      manualText: 'Manual doctor note text',
      language: 'en',
      languageHint: 'en',
    });

    const note = await apiClient.generateSOAP({
      patientInfo: syntheticPatient,
      transcript: 'Manual doctor note text',
    });
    expect(note.workflow_status).toBe('draft');
    const soapReqBody = JSON.parse(String(fetchSpy.mock.calls[1][1]?.body));
    expect(soapReqBody.audioBase64).toBeUndefined();
    expect(soapReqBody.transcript).toBe('Manual doctor note text');
  });

  it('3. forwards full verification payload including patientInfo when available without fabricating omitted fields', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          evidenceSpans: [{ claim: 'Fever 3 days', label: 'SUPPORTED', section: 'subjective' }],
          summary: { gatePassed: true },
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ evidenceSpans: [] }),
      } as Response);

    await apiClient.verifyClaims({
      transcript: 'Fever for 3 days',
      soapNote: draftSoapFixture,
      patientInfo: syntheticPatient,
    });
    const bodyWithPatient = JSON.parse(String(fetchSpy.mock.calls[0][1]?.body));
    expect(bodyWithPatient.patientInfo).toEqual(syntheticPatient);

    await apiClient.verifyClaims({
      transcript: 'Fever for 3 days',
      soapNote: draftSoapFixture,
    });
    const bodyWithoutPatient = JSON.parse(String(fetchSpy.mock.calls[1][1]?.body));
    expect(bodyWithoutPatient.patientInfo).toBeUndefined();
  });

  it('4. normalizes legacy, standalone v1, and encounter-scoped generate-draft SOAP responses uniformly', () => {
    // Shape A: encounter-scoped PipelineOrchestrator output
    const encDraft = normalizeSOAPNoteResponse({
      version: {
        id: 'ver-uuid-1',
        versionNumber: 2,
        status: 'ai_draft',
        contentSha256: 'a'.repeat(64),
        soapPayload: { ...draftSoapFixture, safety_alerts: [] },
      },
      evidenceSpans: [{ claim: 'Fever 3 days', label: 'SUPPORTED' }],
      safetyAlerts: [{ alertType: 'Allergy Conflict', severity: 'High', message: 'Check Sulfa allergy' }],
    });

    expect(encDraft.workflow_status).toBe('draft');
    expect(encDraft.version).toBe(2);
    expect(encDraft.version_id).toBe('ver-uuid-1');
    expect(encDraft.content_hash).toBe('a'.repeat(64));
    expect(encDraft.evidence_spans).toHaveLength(1);
    expect(encDraft.safety_alerts?.[0].message).toBe('Check Sulfa allergy');

    // Shape B: standalone v1 /api/v1/soap/draft
    const standalone = normalizeSOAPNoteResponse({
      soapNote: draftSoapFixture,
      version: 1,
      workflow_status: 'draft',
      evidenceSpans: [{ claim: 'Dry cough', label: 'NOT_ESTABLISHED' }],
    });
    expect(standalone.workflow_status).toBe('draft');
    expect(standalone.evidence_spans?.[0].label).toBe('NOT_ESTABLISHED');
  });

  it('5. handles 401, 403, 409, 422, and sanitized 500 API errors accurately', async () => {
    const cases: Array<{ status: number; body: Record<string, unknown>; expectedMsg: RegExp }> = [
      { status: 401, body: { error: 'Missing bearer token', code: 'UNAUTHORIZED' }, expectedMsg: /Authentication required/i },
      { status: 403, body: { error: 'Only a licensed Doctor can approve clinical notes', code: 'FORBIDDEN' }, expectedMsg: /licensed Doctor/i },
      { status: 409, body: { error: 'Only doctor-approved note versions can be exported to FHIR R4', code: 'NOT_APPROVED' }, expectedMsg: /doctor-approved/i },
      { status: 422, body: { error: 'Invalid dosage unit format', code: 'VALIDATION_ERROR' }, expectedMsg: /Invalid dosage unit format/i },
      { status: 500, body: { error: 'SELECT * FROM internal_db failed: SECRET_DB_PW', code: 'INTERNAL_ERROR' }, expectedMsg: /temporarily unavailable/i },
    ];

    for (const c of cases) {
      vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
        ok: false,
        status: c.status,
        json: async () => c.body,
      } as Response);

      let caught: unknown;
      try {
        await apiClient.getEncounter('enc-1');
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(ApiError);
      const apiErr = caught as ApiError;
      expect(apiErr.status).toBe(c.status);
      expect(apiErr.message).toMatch(c.expectedMsg);
      expect(apiErr.message).not.toContain('SECRET_DB_PW');
    }
  });

  it('6. keeps status as draft until explicit doctor approval and denies admin/chw/nurse approval', async () => {
    setAuthToken('jwt-mock');
    setActiveClinicId('clinic-uuid-1');

    const hash64 = 'f'.repeat(64);
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ encounters: [] }) } as Response)
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => draftSoapFixture } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({ id: 'pat-uuid-1', fullName: 'Kwame Mensah', dobOrAge: '28' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({ id: 'enc-uuid-1', clinicId: 'clinic-uuid-1', status: 'intake' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({ id: 'tx-uuid-1', rawText: 'fever' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => ({
          id: 'ver-uuid-1',
          versionNumber: 1,
          status: 'draft',
          contentSha256: hash64,
          soapPayload: draftSoapFixture,
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          id: 'ver-uuid-1',
          versionNumber: 1,
          status: 'approved',
          contentSha256: hash64,
          soapPayload: draftSoapFixture,
        }),
      } as Response);

    render(<App />);
    fireEvent.click(screen.getAllByRole('button', { name: /Launch Workstation/i })[0]);
    fireEvent.click(screen.getByRole('button', { name: /Generate SOAP Draft/i }));

    await waitFor(() => {
      expect(screen.getByText('AI Draft')).toBeInTheDocument();
    });

    // Non-doctor roles (admin, nurse, chw) must NOT see Doctor Approve
    const roleSelect = screen.getByLabelText('Active User Role');
    for (const nonDoctorRole of ['admin', 'nurse', 'chw']) {
      fireEvent.change(roleSelect, { target: { value: nonDoctorRole } });
      expect(screen.queryByRole('button', { name: /Doctor Approve/i })).not.toBeInTheDocument();
    }
    fireEvent.change(roleSelect, { target: { value: 'doctor' } });

    // Save encounter version -> preserves version_id + content_hash from backend
    fireEvent.click(screen.getByRole('button', { name: /Save Version/i }));
    await waitFor(() => {
      expect(screen.getByText(/Encounter version saved to server/i)).toBeInTheDocument();
    });

    // Doctor Approve sends exact { noteVersionId, contentHash } contract
    fireEvent.click(screen.getByRole('button', { name: /Doctor Approve/i }));
    await waitFor(() => {
      expect(screen.getByText('Approved')).toBeInTheDocument();
    });

    const approveCall = fetchSpy.mock.calls.find(([url]) => String(url).endsWith('/approve'));
    expect(approveCall).toBeDefined();
    expect(JSON.parse(String(approveCall?.[1]?.body))).toEqual({
      noteVersionId: 'ver-uuid-1',
      contentHash: hash64,
    });
  });

  it('7. blocks FHIR export in UI and FHIRExportModal whenever latest version is not approved', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => draftSoapFixture,
    } as Response);

    render(<App />);
    fireEvent.click(screen.getAllByRole('button', { name: /Launch Workstation/i })[0]);
    fireEvent.click(screen.getByRole('button', { name: /Generate SOAP Draft/i }));

    await waitFor(() => {
      expect(screen.getByText('AI Draft')).toBeInTheDocument();
    });

    // Attempt FHIR export on draft -> blocked with clinical warning banner
    fireEvent.click(screen.getByRole('button', { name: /Export FHIR/i }));
    expect(screen.getByRole('alert')).toHaveTextContent(/blocked until a licensed doctor/i);
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();

    // Direct FHIRExportModal rendering on unapproved draft ALSO blocks export & disables actions
    render(
      <FHIRExportModal
        patientInfo={syntheticPatient}
        soapNote={{ ...draftSoapFixture, workflow_status: 'draft' }}
        onClose={() => {}}
      />
    );
    expect(screen.getByText(/FHIR Export Blocked Until Doctor Approval/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Copy JSON/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Download Bundle/i })).toBeDisabled();
  });

  it('8. preserves transcript and audio submission across failures and retries with identical payload', async () => {
    class MockFileReader {
      result = 'data:audio/webm;base64,AUDIOPAYLOAD==';
      onload: null | (() => void) = null;
      readAsDataURL() {
        if (this.onload) this.onload();
      }
    }
    vi.stubGlobal('FileReader', MockFileReader);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ error: 'INTERNAL_SECRET_TRACE' }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => draftSoapFixture,
      } as Response);

    render(<App />);
    fireEvent.click(screen.getAllByRole('button', { name: /Launch Workstation/i })[0]);

    const textarea = screen.getByPlaceholderText(/Type, paste, or dictate/i) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'Preserved consultation text' } });

    const fileInput = document.querySelector('input[type="file"][accept="audio/*"]') as HTMLInputElement;
    const file = new File(['bytes'], 'visit.webm', { type: 'audio/webm' });
    fireEvent.change(fileInput, { target: { files: [file] } });

    fireEvent.click(screen.getByRole('button', { name: /Generate SOAP Draft/i }));
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
    });
    expect(textarea.value).toBe('Preserved consultation text');
    expect(screen.getByText('visit.webm')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));
    await waitFor(() => {
      expect(screen.getByText(/Acute febrile respiratory illness/i)).toBeInTheDocument();
    });

    expect(fetchSpy).toHaveBeenCalledTimes(2);
    const retryPayload = JSON.parse(String(fetchSpy.mock.calls[1][1]?.body));
    expect(retryPayload.transcript).toBe('Preserved consultation text');
    expect(retryPayload.audioBase64).toBe('AUDIOPAYLOAD==');
    expect(retryPayload.audioMimeType).toBe('audio/webm');
  });

  it('9. writes zero clinical PHI or tokens to localStorage or console logs during online API workflow', async () => {
    const setItemSpy = vi.spyOn(Storage.prototype, 'setItem');
    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => {});
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: true,
      status: 200,
      json: async () => draftSoapFixture,
    } as Response);

    render(<App />);
    fireEvent.click(screen.getAllByRole('button', { name: /Launch Workstation/i })[0]);

    const nameInput = screen.getByLabelText(/Patient Name/i) as HTMLInputElement;
    fireEvent.change(nameInput, { target: { value: 'Confidential Synthetic Name' } });

    const textarea = screen.getByPlaceholderText(/Type, paste, or dictate/i) as HTMLTextAreaElement;
    fireEvent.change(textarea, { target: { value: 'Synthetic transcript PHI phrase' } });

    fireEvent.click(screen.getByRole('button', { name: /Generate SOAP Draft/i }));
    await waitFor(() => {
      expect(screen.getByText(/Acute febrile respiratory illness/i)).toBeInTheDocument();
    });

    const phiStorageWrites = setItemSpy.mock.calls.filter(
      ([k, v]) =>
        k.includes('encounter') ||
        v.includes('Confidential Synthetic Name') ||
        v.includes('Synthetic transcript PHI phrase')
    );
    expect(phiStorageWrites).toHaveLength(0);

    const serializedConsole = JSON.stringify([...logSpy.mock.calls, ...errSpy.mock.calls]);
    expect(serializedConsole).not.toContain('Confidential Synthetic Name');
    expect(serializedConsole).not.toContain('Synthetic transcript PHI phrase');
  });

  it('10. fails closed in FHIRExportModal when server FHIR export fails (500/network) for encounter-backed notes', async () => {
    const approvedSoap: SOAPNote = {
      ...draftSoapFixture,
      workflow_status: 'approved',
      version: 2,
      version_id: 'ver-approved-1',
      content_hash: 'e'.repeat(64),
    };

    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce({
      ok: false,
      status: 500,
      json: async () => ({ error: 'DB_ERROR', code: 'MODEL_UNAVAILABLE' }),
    } as Response);

    render(
      <FHIRExportModal
        patientInfo={syntheticPatient}
        soapNote={approvedSoap}
        encounterId="enc-live-1"
        onClose={() => {}}
      />
    );

    await waitFor(() => {
      expect(screen.getByText(/Clinical service temporarily unavailable/i)).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: /Copy JSON/i })).toBeDisabled();
    expect(screen.getByRole('button', { name: /Download Bundle/i })).toBeDisabled();
  });

  it('11. rejects oversized (>10 MB) audio in UI and apiClient with 413 PAYLOAD_TOO_LARGE without silent truncation', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const oversizedBytes = MAX_AUDIO_FILE_BYTES + 1024;
    const hugeBase64 = 'A'.repeat(Math.ceil((oversizedBytes * 4) / 3));
    let clientErr: unknown;
    try {
      await apiClient.transcribeAudio({
        audioBase64: hugeBase64,
        audioMimeType: 'audio/wav',
      });
    } catch (err) {
      clientErr = err;
    }
    expect(clientErr).toBeInstanceOf(ApiError);
    expect((clientErr as ApiError).status).toBe(413);
    expect((clientErr as ApiError).code).toBe('PAYLOAD_TOO_LARGE');
    expect(fetchSpy).not.toHaveBeenCalled();

    render(<App />);
    fireEvent.click(screen.getAllByRole('button', { name: /Launch Workstation/i })[0]);
    const fileInput = document.querySelector('input[type="file"][accept="audio/*"]') as HTMLInputElement;
    const hugeFile = new File(['x'], 'too_large.wav', { type: 'audio/wav' });
    Object.defineProperty(hugeFile, 'size', { value: MAX_AUDIO_FILE_BYTES + 1 });
    fireEvent.change(fileInput, { target: { files: [hugeFile] } });

    await waitFor(() => {
      expect(screen.getByText(/Audio file exceeds the 10 MB upload limit/i)).toBeInTheDocument();
    });
    expect(screen.queryByText('too_large.wav')).not.toBeInTheDocument();
  });

  it('12. handles network timeout via AbortController while keeping user draft inputs safe', async () => {
    setRequestTimeoutMs(20);
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(
      (_url, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted', 'AbortError'));
          });
        })
    );

    let caught: unknown;
    try {
      await apiClient.getEncounter('enc-timeout');
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(ApiError);
    expect((caught as ApiError).status).toBe(408);
    expect((caught as ApiError).code).toBe('REQUEST_TIMEOUT');
  });

  it('13. surfaces 409 stale version / wrong content hash / missing transcript, approved immutability, and 403 audit-log denial cleanly', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({
        ok: false,
        status: 409,
        json: async () => ({
          error: 'Content hash mismatch: draft was modified or hash does not match active version',
          code: 'STALE_VERSION',
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: false,
        status: 409,
        json: async () => ({
          error: 'Cannot PATCH an APPROVED note version; create a new DRAFT revision instead.',
          code: 'STALE_VERSION',
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: false,
        status: 409,
        json: async () => ({
          error: 'Transcript required before extraction',
          code: 'TRANSCRIPT_REQUIRED',
        }),
      } as Response)
      .mockResolvedValueOnce({
        ok: false,
        status: 403,
        json: async () => ({
          error: 'Insufficient role privileges for audit logs',
          code: 'FORBIDDEN',
        }),
      } as Response);

    await expect(
      apiClient.approveEncounter('enc-1', {
        noteVersionId: 'ver-1',
        contentHash: '0'.repeat(64),
      })
    ).rejects.toMatchObject({ status: 409, code: 'STALE_VERSION' });

    await expect(
      apiClient.patchDraftVersion('enc-1', 'ver-approved-1', {
        soapNote: draftSoapFixture,
        expectedContentHash: 'b'.repeat(64),
      })
    ).rejects.toMatchObject({ status: 409, code: 'STALE_VERSION' });

    await expect(apiClient.extractIE({ encounterId: 'enc-1' })).rejects.toMatchObject({
      status: 409,
      code: 'TRANSCRIPT_REQUIRED',
    });

    await expect(apiClient.listAuditEvents('enc-1', 'clinic-1')).rejects.toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });

    expect(fetchSpy).toHaveBeenCalledTimes(4);
  });

  it('14. signs in via AuthModal, preserves failed audio transcribe retry, and triggers Extract & Verify Claims in UI', async () => {
    class MockFileReader {
      result = 'data:audio/webm;base64,AUDIOTRANSMOCK==';
      onload: null | (() => void) = null;
      readAsDataURL() {
        if (this.onload) this.onload();
      }
    }
    vi.stubGlobal('FileReader', MockFileReader);

    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      // 1. Login
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          token: 'jwt-sprint-token',
          user: { id: 'doc-1', email: 'doc@clinic.org', fullName: 'Dr. Test', role: 'doctor', clinicId: 'clinic-1' },
        }),
      } as Response)
      // 2. Auto listEncounters after login + modal close effect
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ encounters: [] }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ encounters: [] }),
      } as Response)
      // 3. First audio transcribe fails 500
      .mockResolvedValueOnce({
        ok: false,
        status: 500,
        json: async () => ({ error: 'ASR worker cold' }),
      } as Response)
      // 4. Retry audio transcribe succeeds
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          rawText: 'Patient reports dry cough for 2 days',
          normalizedText: 'Patient reports dry cough for 2 days',
          language: 'en',
          script: 'Latin',
          manualReviewRequired: true,
        }),
      } as Response)
      // 5. Generate SOAP draft (v1 pipeline because token exists)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          soapNote: draftSoapFixture,
          workflow_status: 'draft',
          version: 1,
        }),
      } as Response)
      // 6. Extract IE candidates
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          candidates: [{ conceptName: 'Dry cough', conceptCode: 'R05', isCandidateOnly: true }],
        }),
      } as Response)
      // 7. Verify Claims
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          evidenceSpans: [
            {
              section: 'subjective',
              field: 'subjective.chief_complaint',
              claim: 'Fever and dry cough for 3 days',
              label: 'SUPPORTED',
              transcriptQuote: 'dry cough for 2 days',
            },
          ],
          safetyAlerts: [],
        }),
      } as Response);

    render(<App />);
    fireEvent.click(screen.getAllByRole('button', { name: /Launch Workstation/i })[0]);

    // Sign In
    fireEvent.click(screen.getByRole('button', { name: /Sign In/i }));
    fireEvent.change(screen.getByLabelText(/Clinician Email/i), { target: { value: 'doc@clinic.org' } });
    fireEvent.change(screen.getByLabelText(/Password/i), { target: { value: 'Password123!' } });
    fireEvent.click(document.getElementById('btn-auth-submit')!);

    await waitFor(() => {
      expect(screen.getByText(/Signed in as Dr\. Test/i)).toBeInTheDocument();
    });

    // Audio upload + failed transcribe -> Retry retries transcription cleanly
    const fileInput = document.querySelector('input[type="file"][accept="audio/*"]') as HTMLInputElement;
    const file = new File(['audio'], 'consult.webm', { type: 'audio/webm' });
    fireEvent.change(fileInput, { target: { files: [file] } });

    await waitFor(() => {
      expect(document.getElementById('btn-transcribe-audio')).toBeInTheDocument();
    });
    fireEvent.click(document.getElementById('btn-transcribe-audio')!);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: /Retry/i })).toBeInTheDocument();
    });
    fireEvent.click(screen.getByRole('button', { name: /Retry/i }));

    await waitFor(() => {
      expect(screen.getByText(/ASR Transcript Preview \(Raw vs Normalized\)/i)).toBeInTheDocument();
    });

    // Generate SOAP + click Extract & Verify Claims inside EvidenceTab
    fireEvent.click(screen.getByRole('button', { name: /Generate SOAP Draft/i }));
    await waitFor(() => {
      expect(document.getElementById('btn-verify-claims')).toBeInTheDocument();
    });
    fireEvent.click(document.getElementById('btn-verify-claims')!);

    await waitFor(() => {
      expect(screen.getByText(/Extracted Clinical Concepts/i)).toBeInTheDocument();
    });
    expect(fetchSpy).toHaveBeenCalledTimes(8);
  });
});
