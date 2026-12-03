import {
  AuthSession,
  AuditEventRecord,
  EncounterRecord,
  EncounterWorkflowStatus,
  EvidenceSpan,
  PatientInfo,
  SOAPNote,
  SOAPVersionRecord,
  TranscriptComparison,
} from '../types';

export class ApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, message: string, code = 'API_ERROR') {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

let inMemoryAuthToken: string | null = null;

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

function buildHeaders(isJson = true, extra?: HeadersInit): HeadersInit {
  const headers: Record<string, string> = {};
  if (isJson) {
    headers['Content-Type'] = 'application/json';
  }
  if (inMemoryAuthToken) {
    headers['Authorization'] = `Bearer ${inMemoryAuthToken}`;
  }
  if (extra && typeof extra === 'object' && !Array.isArray(extra)) {
    Object.assign(headers, extra);
  }
  return headers;
}

async function requestJson<T>(url: string, init: RequestInit = {}): Promise<T> {
  const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData;
  const response = await fetch(url, {
    credentials: 'include',
    ...init,
    headers: buildHeaders(!isFormData, init.headers),
  });

  if (!response.ok) {
    let safeMessage = `Request failed (${response.status})`;
    let code = `HTTP_${response.status}`;
    try {
      const errBody = await response.json();
      if (typeof errBody?.code === 'string') code = errBody.code;
      if (response.status === 401) {
        safeMessage = 'Authentication required. Please sign in to continue.';
      } else if (response.status === 403) {
        safeMessage = errBody?.message || 'You do not have permission for this clinical action.';
      } else if (response.status >= 500) {
        safeMessage = 'Clinical service temporarily unavailable. Please try again.';
      } else if (typeof errBody?.message === 'string') {
        safeMessage = errBody.message;
      } else if (typeof errBody?.error === 'string') {
        safeMessage = errBody.error;
      }
    } catch {
      // Ignore JSON parse errors on error bodies
    }
    throw new ApiError(response.status, safeMessage, code);
  }

  if (response.status === 204) {
    return undefined as unknown as T;
  }

  return (await response.json()) as T;
}

export function normalizeSOAPNoteResponse(raw: unknown): SOAPNote {
  const payload = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const noteCandidate = (payload.soapNote && typeof payload.soapNote === 'object'
    ? payload.soapNote
    : payload) as SOAPNote;

  if (!noteCandidate || !noteCandidate.subjective || !noteCandidate.assessment) {
    throw new ApiError(502, 'Invalid SOAP note payload returned by server.', 'INVALID_RESPONSE_PAYLOAD');
  }

  const evidenceSpans = Array.isArray(noteCandidate.evidence_spans)
    ? noteCandidate.evidence_spans
    : Array.isArray(payload.evidenceSpans)
    ? (payload.evidenceSpans as EvidenceSpan[])
    : undefined;

  const transcriptComparison = noteCandidate.transcript_comparison
    || (payload.transcriptComparison as TranscriptComparison | undefined);

  return {
    ...noteCandidate,
    workflow_status: noteCandidate.workflow_status || 'draft',
    version: noteCandidate.version ?? 1,
    evidence_spans: evidenceSpans,
    transcript_comparison: transcriptComparison,
  };
}

export interface GenerateSOAPRequest {
  patientInfo: PatientInfo;
  transcript: string;
  audioBase64?: string;
  audioMimeType?: string;
  encounterId?: string;
  useV1Pipeline?: boolean;
}

export const apiClient = {
  // Auth
  async login(credentials: { email: string; password: string }): Promise<AuthSession> {
    const data = await requestJson<AuthSession>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify(credentials),
    });
    if (data.token) {
      setAuthToken(data.token);
    }
    return data;
  },

  async getMe(): Promise<AuthSession> {
    return requestJson<AuthSession>('/api/v1/auth/me', { method: 'GET' });
  },

  async logout(): Promise<void> {
    try {
      await requestJson<void>('/api/v1/auth/logout', { method: 'POST' });
    } finally {
      setAuthToken(null);
    }
  },

  // Clinic & Patients (aligned with contracts/openapi.yaml)
  async listPatients(search?: string, clinicId = 'demo-clinic'): Promise<PatientInfo[]> {
    const query = search ? `?q=${encodeURIComponent(search)}` : '';
    const data = await requestJson<{ patients?: PatientInfo[] } | PatientInfo[]>(
      `/api/v1/clinics/${encodeURIComponent(clinicId)}/patients${query}`,
      { method: 'GET' }
    );
    return Array.isArray(data) ? data : data.patients || [];
  },

  async createPatient(patient: PatientInfo, clinicId = 'demo-clinic'): Promise<PatientInfo> {
    return requestJson<PatientInfo>(
      `/api/v1/clinics/${encodeURIComponent(clinicId)}/patients`,
      {
        method: 'POST',
        body: JSON.stringify(patient),
      }
    );
  },

  // Encounters
  async listEncounters(clinicId = 'demo-clinic'): Promise<EncounterRecord[]> {
    const data = await requestJson<{ encounters?: EncounterRecord[] } | EncounterRecord[]>(
      `/api/v1/clinics/${encodeURIComponent(clinicId)}/encounters`,
      { method: 'GET' }
    );
    return Array.isArray(data) ? data : data.encounters || [];
  },

  async createEncounter(
    payload: {
      patientId?: string;
      patientInfo: PatientInfo;
      transcript: string;
      encounterType?: string;
    },
    clinicId = 'demo-clinic'
  ): Promise<EncounterRecord> {
    return requestJson<EncounterRecord>(
      `/api/v1/clinics/${encodeURIComponent(clinicId)}/encounters`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  async getEncounter(encounterId: string): Promise<EncounterRecord> {
    return requestJson<EncounterRecord>(
      `/api/v1/encounters/${encodeURIComponent(encounterId)}`,
      { method: 'GET' }
    );
  },

  async deleteEncounter(encounterId: string): Promise<void> {
    return requestJson<void>(
      `/api/v1/encounters/${encodeURIComponent(encounterId)}`,
      { method: 'DELETE' }
    );
  },

  // Audio upload / transcribe
  async transcribeAudio(payload: {
    encounterId?: string;
    file?: File;
    audioBase64?: string;
    audioMimeType?: string;
    language?: string;
  }): Promise<TranscriptComparison> {
    const endpoint = payload.encounterId
      ? `/api/v1/encounters/${encodeURIComponent(payload.encounterId)}/transcribe`
      : '/api/v1/audio/transcribe';

    if (payload.file && !payload.audioBase64) {
      const formData = new FormData();
      formData.append('audio', payload.file);
      if (payload.encounterId) formData.append('encounterId', payload.encounterId);
      if (payload.language) formData.append('language', payload.language);
      return requestJson<TranscriptComparison>(endpoint, {
        method: 'POST',
        body: formData,
      });
    }

    return requestJson<TranscriptComparison>(endpoint, {
      method: 'POST',
      body: JSON.stringify({
        encounterId: payload.encounterId,
        audioBase64: payload.audioBase64,
        audioMimeType: payload.audioMimeType,
        language: payload.language,
      }),
    });
  },

  // Clinical IE & Verification
  async extractIE(payload: {
    encounterId?: string;
    patientInfo: PatientInfo;
    transcript: string;
  }): Promise<Record<string, unknown>> {
    const endpoint = payload.encounterId
      ? `/api/v1/encounters/${encodeURIComponent(payload.encounterId)}/extract`
      : '/api/v1/ie/extract';
    return requestJson<Record<string, unknown>>(endpoint, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  },

  async verifyClaims(payload: {
    encounterId?: string;
    transcript: string;
    soapNote: SOAPNote;
  }): Promise<{ evidenceSpans: EvidenceSpan[]; summary?: Record<string, unknown> }> {
    const endpoint = payload.encounterId
      ? `/api/v1/encounters/${encodeURIComponent(payload.encounterId)}/verify`
      : '/api/v1/verify';
    return requestJson<{ evidenceSpans: EvidenceSpan[]; summary?: Record<string, unknown> }>(
      endpoint,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  // SOAP Draft & Versions
  async draftSOAP(payload: {
    encounterId?: string;
    patientInfo: PatientInfo;
    transcript: string;
    audioBase64?: string;
    audioMimeType?: string;
  }): Promise<SOAPNote> {
    const endpoint = payload.encounterId
      ? `/api/v1/encounters/${encodeURIComponent(payload.encounterId)}/generate-draft`
      : '/api/v1/soap/draft';
    const data = await requestJson<unknown>(endpoint, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return normalizeSOAPNoteResponse(data);
  },

  async saveVersion(
    encounterId: string,
    payload: {
      soapNote: SOAPNote;
      status?: EncounterWorkflowStatus;
      reviewComment?: string;
    }
  ): Promise<SOAPVersionRecord> {
    return requestJson<SOAPVersionRecord>(
      `/api/v1/encounters/${encodeURIComponent(encounterId)}/versions`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  // Doctor Approval / Rejection Gate
  async approveEncounter(
    encounterId: string,
    payload: { versionId?: string; comment?: string } = {}
  ): Promise<EncounterRecord> {
    return requestJson<EncounterRecord>(
      `/api/v1/encounters/${encodeURIComponent(encounterId)}/approve`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  async rejectEncounter(
    encounterId: string,
    payload: { reason: string; versionId?: string }
  ): Promise<EncounterRecord> {
    return requestJson<EncounterRecord>(
      `/api/v1/encounters/${encodeURIComponent(encounterId)}/reject`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
  },

  // FHIR & Audit
  async exportFHIR(encounterId: string, versionId = 'latest'): Promise<Record<string, unknown>> {
    return requestJson<Record<string, unknown>>(
      `/api/v1/encounters/${encodeURIComponent(encounterId)}/versions/${encodeURIComponent(versionId)}/fhir`,
      { method: 'GET' }
    );
  },

  async listAuditEvents(encounterId?: string, clinicId = 'demo-clinic'): Promise<AuditEventRecord[]> {
    const query = encounterId ? `?encounterId=${encodeURIComponent(encounterId)}` : '';
    const data = await requestJson<{ events?: AuditEventRecord[] } | AuditEventRecord[]>(
      `/api/v1/clinics/${encodeURIComponent(clinicId)}/audit-logs${query}`,
      { method: 'GET' }
    );
    return Array.isArray(data) ? data : data.events || [];
  },

  // Compatibility adapter for /api/medscribe/generate + optional v1 pipeline
  async generateSOAP(payload: GenerateSOAPRequest): Promise<SOAPNote> {
    if (payload.useV1Pipeline) {
      try {
        return await this.draftSOAP({
          encounterId: payload.encounterId,
          patientInfo: payload.patientInfo,
          transcript: payload.transcript,
          audioBase64: payload.audioBase64,
          audioMimeType: payload.audioMimeType,
        });
      } catch (err) {
        if (!(err instanceof ApiError && err.status === 404)) {
          throw err;
        }
      }
    }

    const data = await requestJson<unknown>('/api/medscribe/generate', {
      method: 'POST',
      body: JSON.stringify({
        patientInfo: payload.patientInfo,
        transcript: payload.transcript,
        audioBase64: payload.audioBase64,
        audioMimeType: payload.audioMimeType,
      }),
    });

    return normalizeSOAPNoteResponse(data);
  },
};
