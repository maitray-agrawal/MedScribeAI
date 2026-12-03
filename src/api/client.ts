import {
  AuthSession,
  AuthUser,
  AuditEventRecord,
  EncounterRecord,
  EncounterWorkflowStatus,
  EvidenceSpan,
  PatientInfo,
  SafetyAlert,
  SOAPNote,
  SOAPVersionRecord,
  TranscriptComparison,
  UserRole,
} from '../types';

export class ApiError extends Error {
  status: number;
  code: string;
  requestId?: string;

  constructor(status: number, message: string, code = 'API_ERROR', requestId?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.requestId = requestId;
  }
}

let inMemoryAuthToken: string | null = null;
let inMemoryActiveClinicId: string | null = null;
export const MAX_AUDIO_FILE_BYTES = 10 * 1024 * 1024; // 10 MB aligned with backend MAX_AUDIO_BYTES
let defaultRequestTimeoutMs = 30000;

export function setRequestTimeoutMs(ms: number): void {
  defaultRequestTimeoutMs = ms;
}

export function estimateBase64Bytes(base64Str: string): number {
  const commaIdx = base64Str.indexOf(',');
  const payload =
    commaIdx !== -1 && base64Str.slice(0, commaIdx).includes('base64')
      ? base64Str.slice(commaIdx + 1)
      : base64Str;
  const cleaned = payload.replace(/\s+/g, '');
  if (!cleaned) return 0;
  let padding = 0;
  if (cleaned.endsWith('==')) padding = 2;
  else if (cleaned.endsWith('=')) padding = 1;
  return Math.max(0, Math.floor((cleaned.length * 3) / 4) - padding);
}

export function assertClientAudioWithinLimit(audioBase64: string): void {
  if (estimateBase64Bytes(audioBase64) > MAX_AUDIO_FILE_BYTES) {
    throw new ApiError(
      413,
      'Audio file exceeds the 10 MB upload limit. Please select a smaller recording.',
      'PAYLOAD_TOO_LARGE'
    );
  }
}

export function setAuthToken(token: string | null): void {
  inMemoryAuthToken = token;
}

export function getAuthToken(): string | null {
  return inMemoryAuthToken;
}

export function setActiveClinicId(clinicId: string | null): void {
  inMemoryActiveClinicId = clinicId;
}

export function getActiveClinicId(): string {
  return inMemoryActiveClinicId || 'demo-clinic';
}

export async function fileToBase64(file: File): Promise<string> {
  if (!file || file.size === 0) {
    throw new ApiError(400, 'Selected audio file is empty.', 'EMPTY_AUDIO_FILE');
  }
  if (file.size > MAX_AUDIO_FILE_BYTES) {
    throw new ApiError(
      413,
      'Audio file exceeds the 10 MB upload limit. Please select a smaller recording.',
      'PAYLOAD_TOO_LARGE'
    );
  }

  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] || '' : result;
      if (!base64.trim()) {
        reject(new ApiError(400, 'Unable to read audio file payload.', 'INVALID_AUDIO_FILE'));
        return;
      }
      resolve(base64);
    };
    reader.onerror = () => {
      reject(new ApiError(400, 'Failed to read audio file.', 'AUDIO_READ_FAILED'));
    };
    reader.readAsDataURL(file);
  });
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

function resolveApiUrl(url: string): string {
  const configuredBase = (
    (typeof import.meta !== 'undefined' &&
      (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL) ||
    ''
  )
    .trim()
    .replace(/\/$/, '');
  if (!configuredBase || !url.startsWith('/')) {
    return url;
  }
  return `${configuredBase}${url}`;
}

async function requestJson<T>(
  url: string,
  init: RequestInit = {},
  timeoutMs = defaultRequestTimeoutMs
): Promise<T> {
  const targetUrl = resolveApiUrl(url);
  const isFormData = typeof FormData !== 'undefined' && init.body instanceof FormData;
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  let timedOut = false;
  const timer =
    controller && timeoutMs > 0
      ? setTimeout(() => {
          timedOut = true;
          controller.abort();
        }, timeoutMs)
      : null;

  let response: Response;
  try {
    response = await fetch(targetUrl, {
      credentials: 'include',
      ...init,
      ...(controller && !init.signal ? { signal: controller.signal } : {}),
      headers: buildHeaders(!isFormData, init.headers),
    });
  } catch (err) {
    if (timedOut || (err instanceof Error && err.name === 'AbortError')) {
      throw new ApiError(
        408,
        'Request timed out. Your transcript and audio inputs are preserved — please retry.',
        'REQUEST_TIMEOUT'
      );
    }
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }

  if (!response.ok) {
    let safeMessage = `Request failed (${response.status})`;
    let code = `HTTP_${response.status}`;
    let requestId: string | undefined;
    try {
      const errBody = await response.json();
      if (typeof errBody?.code === 'string') code = errBody.code;
      if (typeof errBody?.requestId === 'string') requestId = errBody.requestId;
      const bodyMsg =
        typeof errBody?.error === 'string'
          ? errBody.error
          : typeof errBody?.message === 'string'
          ? errBody.message
          : undefined;

      if (response.status === 401) {
        safeMessage = 'Authentication required. Please sign in to continue.';
      } else if (response.status === 403) {
        safeMessage = bodyMsg || 'You do not have permission for this clinical action.';
      } else if (response.status >= 500) {
        safeMessage = 'Clinical service temporarily unavailable. Please try again.';
      } else if (bodyMsg) {
        safeMessage = bodyMsg;
      }
    } catch {
      // Ignore JSON parse errors on error bodies
    }
    throw new ApiError(response.status, safeMessage, code, requestId);
  }

  if (response.status === 204) {
    return undefined as unknown as T;
  }

  return (await response.json()) as T;
}

function normalizeUserRole(rawRole: unknown): UserRole {
  if (rawRole === 'doctor' || rawRole === 'nurse' || rawRole === 'chw' || rawRole === 'admin') {
    return rawRole;
  }
  if (rawRole === 'super_admin' || rawRole === 'clinic_admin') {
    return 'admin';
  }
  if (rawRole === 'receptionist') {
    return 'chw';
  }
  return 'chw';
}

function normalizeAuthUser(raw: unknown): AuthUser | null {
  if (!raw || typeof raw !== 'object') return null;
  const u = raw as Record<string, unknown>;
  if (!u.id || !u.email) return null;
  return {
    id: String(u.id),
    email: String(u.email),
    name: String(u.name ?? u.fullName ?? u.email),
    role: normalizeUserRole(u.role),
    clinicId: u.clinicId ? String(u.clinicId) : undefined,
    clinicName: u.clinicName ? String(u.clinicName) : undefined,
  };
}

function normalizePatientRecord(raw: unknown): PatientInfo & { id: string; clinicId?: string } {
  const row = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const source = (row.patient && typeof row.patient === 'object' ? row.patient : row) as Record<
    string,
    unknown
  >;
  return {
    id: String(source.id || ''),
    clinicId: source.clinicId ? String(source.clinicId) : undefined,
    name: String(source.name ?? source.fullName ?? ''),
    age: (source.age ?? source.dobOrAge ?? '') as number | string,
    sex: source.sex ? String(source.sex) : undefined,
    gender: source.gender ? String(source.gender) : source.sex ? String(source.sex) : undefined,
    medicalHistory: source.medicalHistory ? String(source.medicalHistory) : undefined,
    currentMedications: source.currentMedications ? String(source.currentMedications) : undefined,
    knownAllergies: source.knownAllergies ? String(source.knownAllergies) : undefined,
    encounterType: source.encounterType ? String(source.encounterType) : undefined,
    clinicLocation: source.clinicLocation ? String(source.clinicLocation) : undefined,
  };
}

function mapWorkflowStatus(raw: unknown): EncounterWorkflowStatus {
  if (
    raw === 'intake' ||
    raw === 'draft' ||
    raw === 'in_review' ||
    raw === 'approved' ||
    raw === 'rejected'
  ) {
    return raw;
  }
  if (raw === 'ai_draft') {
    return 'draft';
  }
  return 'draft';
}

function normalizeVersionRecord(raw: unknown): SOAPVersionRecord {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const soapNote = ((v.soapNote ?? v.soapPayload) || {}) as SOAPNote;
  const status = mapWorkflowStatus(v.status);
  return {
    version: Number(v.version ?? v.versionNumber ?? 1),
    versionId: String(v.versionId ?? v.id ?? ''),
    hash: v.hash ? String(v.hash) : v.contentSha256 ? String(v.contentSha256) : undefined,
    createdAt: String(v.createdAt ?? new Date().toISOString()),
    createdBy: v.createdBy ? String(v.createdBy) : undefined,
    createdByRole: v.createdByRole ? normalizeUserRole(v.createdByRole) : undefined,
    status,
    soapNote: {
      ...soapNote,
      workflow_status: status,
      version: Number(v.version ?? v.versionNumber ?? soapNote.version ?? 1),
      version_id: String(v.versionId ?? v.id ?? soapNote.version_id ?? ''),
      content_hash: v.hash
        ? String(v.hash)
        : v.contentSha256
        ? String(v.contentSha256)
        : soapNote.content_hash,
    },
    reviewComment: v.reviewComment ? String(v.reviewComment) : undefined,
  };
}

function normalizeTranscriptComparisonResponse(
  raw: unknown,
  fallbackLanguage?: string
): TranscriptComparison {
  const res = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const rawText = String(res.rawText ?? '');
  const normalizedText = String(res.normalizedText ?? res.postprocessedText ?? rawText);
  const language = String(res.language ?? res.languageCode ?? fallbackLanguage ?? 'unknown');
  const script = String(res.script ?? 'Latin');
  const uncertainSpans = Array.isArray(res.uncertainSpans)
    ? (res.uncertainSpans as TranscriptComparison['uncertainSpans'])
    : [];
  const warnings = Array.isArray(res.warnings) ? (res.warnings as string[]) : [];
  const manualReviewRequired =
    typeof res.manualReviewRequired === 'boolean' ? res.manualReviewRequired : true;

  return {
    rawText,
    normalizedText,
    language,
    script,
    uncertainSpans,
    warnings,
    manualReviewRequired,
  };
}

export function normalizeSOAPNoteResponse(raw: unknown): SOAPNote {
  const payload = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const versionObj =
    payload.version && typeof payload.version === 'object'
      ? (payload.version as Record<string, unknown>)
      : null;

  const noteCandidate = (
    payload.soapNote && typeof payload.soapNote === 'object'
      ? payload.soapNote
      : versionObj?.soapPayload && typeof versionObj.soapPayload === 'object'
      ? versionObj.soapPayload
      : payload.soapPayload && typeof payload.soapPayload === 'object'
      ? payload.soapPayload
      : payload
  ) as SOAPNote;

  if (!noteCandidate || !noteCandidate.subjective || !noteCandidate.assessment) {
    throw new ApiError(502, 'Invalid SOAP note payload returned by server.', 'INVALID_RESPONSE_PAYLOAD');
  }

  const evidenceSpans = Array.isArray(noteCandidate.evidence_spans)
    ? noteCandidate.evidence_spans
    : Array.isArray(payload.evidenceSpans)
    ? (payload.evidenceSpans as EvidenceSpan[])
    : undefined;

  const safetyAlerts = Array.isArray(noteCandidate.safety_alerts) && noteCandidate.safety_alerts.length > 0
    ? noteCandidate.safety_alerts
    : Array.isArray(payload.safetyAlerts)
    ? (payload.safetyAlerts as Array<Record<string, unknown>>).map((a) => ({
        type: String(a.alertType ?? a.type ?? 'Drug Interaction') as SafetyAlert['type'],
        severity: String(a.severity ?? 'Medium') as SafetyAlert['severity'],
        message: String(a.message ?? ''),
      }))
    : noteCandidate.safety_alerts;

  const transcriptComparison =
    noteCandidate.transcript_comparison ||
    (payload.transcriptComparison as TranscriptComparison | undefined);

  const workflowStatus = mapWorkflowStatus(
    versionObj?.status ?? payload.workflow_status ?? noteCandidate.workflow_status ?? 'draft'
  );
  const versionNumber = Number(
    versionObj?.versionNumber ?? payload.version ?? noteCandidate.version ?? 1
  );
  const versionId = versionObj?.id
    ? String(versionObj.id)
    : payload.versionId
    ? String(payload.versionId)
    : noteCandidate.version_id;
  const contentHash = versionObj?.contentSha256
    ? String(versionObj.contentSha256)
    : payload.contentHash
    ? String(payload.contentHash)
    : noteCandidate.content_hash;

  return {
    ...noteCandidate,
    safety_alerts: safetyAlerts,
    workflow_status: workflowStatus,
    version: Number.isFinite(versionNumber) ? versionNumber : 1,
    version_id: versionId,
    content_hash: contentHash,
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
  transcriptId?: string;
  provider?: 'gemini' | 'qwen' | 'auto';
  useV1Pipeline?: boolean;
}

export const apiClient = {
  // Auth
  async login(credentials: { email: string; password: string }): Promise<AuthSession> {
    const data = await requestJson<Record<string, unknown>>('/api/v1/auth/login', {
      method: 'POST',
      body: JSON.stringify(credentials),
    });
    const token = typeof data.token === 'string' ? data.token : undefined;
    if (token) {
      setAuthToken(token);
    }
    const user = normalizeAuthUser(data.user);
    if (user?.clinicId) {
      setActiveClinicId(user.clinicId);
    }
    return {
      authenticated: Boolean(user),
      user,
      token,
      expiresAt: typeof data.expiresAt === 'string' ? data.expiresAt : undefined,
    };
  },

  async getMe(): Promise<AuthSession> {
    const data = await requestJson<Record<string, unknown>>('/api/v1/auth/me', { method: 'GET' });
    const rawUser = data.user && typeof data.user === 'object' ? data.user : data;
    const user = normalizeAuthUser(rawUser);
    if (user?.clinicId) {
      setActiveClinicId(user.clinicId);
    }
    return {
      authenticated: typeof data.authenticated === 'boolean' ? data.authenticated : Boolean(user),
      user,
      expiresAt: typeof data.expiresAt === 'string' ? data.expiresAt : undefined,
    };
  },

  async logout(): Promise<void> {
    try {
      await requestJson<void>('/api/v1/auth/logout', { method: 'POST' });
    } finally {
      setAuthToken(null);
      setActiveClinicId(null);
    }
  },

  // Clinic & Patients (aligned with contracts/openapi.yaml + server/routes/v1/patients.ts)
  async listPatients(search?: string, clinicId = getActiveClinicId()): Promise<PatientInfo[]> {
    const query = search ? `?q=${encodeURIComponent(search)}` : '';
    const data = await requestJson<{ patients?: unknown[] } | unknown[]>(
      `/api/v1/clinics/${encodeURIComponent(clinicId)}/patients${query}`,
      { method: 'GET' }
    );
    const list = Array.isArray(data) ? data : data.patients || [];
    return list.map(normalizePatientRecord);
  },

  async createPatient(
    patient: PatientInfo,
    clinicId = getActiveClinicId()
  ): Promise<PatientInfo & { id: string }> {
    const data = await requestJson<unknown>(
      `/api/v1/clinics/${encodeURIComponent(clinicId)}/patients`,
      {
        method: 'POST',
        body: JSON.stringify(patient),
      }
    );
    return normalizePatientRecord(data);
  },

  // Encounters
  async listEncounters(clinicId = getActiveClinicId()): Promise<EncounterRecord[]> {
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
      attendingDoctorId?: string;
    },
    clinicId = getActiveClinicId()
  ): Promise<EncounterRecord> {
    let resolvedPatientId = payload.patientId || payload.patientInfo?.id;
    let resolvedPatient = payload.patientInfo;

    if (!resolvedPatientId) {
      if (!payload.patientInfo?.name?.trim()) {
        throw new ApiError(400, 'Patient name is required before creating an encounter.', 'PATIENT_REQUIRED');
      }
      const createdPatient = await this.createPatient(payload.patientInfo, clinicId);
      resolvedPatientId = createdPatient.id;
      resolvedPatient = createdPatient;
    }

    const enc = await requestJson<Record<string, unknown>>(
      `/api/v1/clinics/${encodeURIComponent(clinicId)}/encounters`,
      {
        method: 'POST',
        body: JSON.stringify({
          patientId: resolvedPatientId,
          encounterType: payload.encounterType || payload.patientInfo?.encounterType || 'Primary Care Consultation',
          ...(payload.attendingDoctorId ? { attendingDoctorId: payload.attendingDoctorId } : {}),
        }),
      }
    );

    const encounterId = String(enc.id || '');
    if (encounterId && payload.transcript?.trim()) {
      await this.transcribeAudio({
        encounterId,
        manualText: payload.transcript.trim(),
      });
    }

    return {
      id: encounterId,
      timestamp: String(enc.createdAt ?? new Date().toISOString()),
      patientId: resolvedPatientId,
      clinicId: String(enc.clinicId ?? clinicId),
      patientInfo: resolvedPatient,
      encounterType: String(enc.encounterType ?? payload.encounterType ?? 'Primary Care Consultation'),
      transcript: payload.transcript,
      soapNote: (enc.soapNote as SOAPNote) || ({} as SOAPNote),
      status: mapWorkflowStatus(enc.status ?? 'intake'),
      workflowStatus: mapWorkflowStatus(enc.status ?? 'intake'),
    };
  },

  async getEncounter(encounterId: string): Promise<EncounterRecord> {
    const raw = await requestJson<Record<string, unknown>>(
      `/api/v1/encounters/${encodeURIComponent(encounterId)}`,
      { method: 'GET' }
    );

    if (raw.soapNote && raw.patientInfo) {
      return raw as unknown as EncounterRecord;
    }

    const enc = (raw.encounter && typeof raw.encounter === 'object'
      ? raw.encounter
      : raw) as Record<string, unknown>;
    const patient = raw.patient ? normalizePatientRecord(raw.patient) : ({ name: '', age: '' } as PatientInfo);
    const transcripts = Array.isArray(raw.transcripts) ? (raw.transcripts as Array<Record<string, unknown>>) : [];
    const versions = Array.isArray(raw.versions) ? raw.versions.map(normalizeVersionRecord) : [];
    const latestVersion = versions[0];
    const evidenceSpans = Array.isArray(raw.evidenceSpans) ? (raw.evidenceSpans as EvidenceSpan[]) : undefined;

    const latestTranscript = transcripts[0];
    const status = mapWorkflowStatus(latestVersion?.status ?? enc.status ?? 'intake');

    return {
      id: String(enc.id || encounterId),
      timestamp: String(enc.createdAt ?? new Date().toISOString()),
      patientId: enc.patientId ? String(enc.patientId) : patient.id,
      clinicId: enc.clinicId ? String(enc.clinicId) : undefined,
      patientInfo: patient,
      encounterType: enc.encounterType ? String(enc.encounterType) : undefined,
      transcript: String(latestTranscript?.rawText ?? ''),
      soapNote: latestVersion
        ? {
            ...latestVersion.soapNote,
            evidence_spans: evidenceSpans ?? latestVersion.soapNote.evidence_spans,
          }
        : ({} as SOAPNote),
      status,
      workflowStatus: status,
      currentVersion: latestVersion?.version,
      versionId: latestVersion?.versionId,
      contentHash: latestVersion?.hash,
      versions,
      evidenceSpans,
    };
  },

  async deleteEncounter(encounterId: string): Promise<void> {
    return requestJson<void>(
      `/api/v1/encounters/${encodeURIComponent(encounterId)}`,
      { method: 'DELETE' }
    );
  },

  // Audio upload / transcribe (always sends JSON with base64 matching live backend parsers)
  async transcribeAudio(payload: {
    encounterId?: string;
    manualText?: string;
    file?: File;
    audioBase64?: string;
    audioMimeType?: string;
    language?: string;
    languageHint?: string;
  }): Promise<TranscriptComparison & { id?: string; transcriptId?: string; versionNumber?: number }> {
    const endpoint = payload.encounterId
      ? `/api/v1/encounters/${encodeURIComponent(payload.encounterId)}/transcribe`
      : '/api/v1/audio/transcribe';

    if (payload.encounterId && payload.manualText?.trim()) {
      const data = await requestJson<Record<string, unknown>>(endpoint, {
        method: 'POST',
        body: JSON.stringify({
          manualText: payload.manualText.trim(),
          language: payload.language,
          languageHint: payload.languageHint ?? payload.language,
        }),
      });
      return {
        ...normalizeTranscriptComparisonResponse(data, payload.languageHint ?? payload.language),
        id: data.id ? String(data.id) : undefined,
        transcriptId: data.id ? String(data.id) : undefined,
        versionNumber: typeof data.versionNumber === 'number' ? data.versionNumber : undefined,
      };
    }

    let resolvedBase64 = payload.audioBase64?.trim() || '';
    const resolvedMimeType = payload.audioMimeType || payload.file?.type || 'audio/webm';

    if (!resolvedBase64 && payload.file) {
      resolvedBase64 = await fileToBase64(payload.file);
    }

    if (!resolvedBase64) {
      throw new ApiError(400, 'Audio input or transcript text is required.', 'AUDIO_REQUIRED');
    }
    assertClientAudioWithinLimit(resolvedBase64);

    const bodyPayload: Record<string, unknown> = {
      audioBase64: resolvedBase64,
      audioMimeType: resolvedMimeType,
      ...(payload.language ? { language: payload.language } : {}),
      ...(payload.languageHint || payload.language
        ? { languageHint: payload.languageHint ?? payload.language }
        : {}),
    };

    const data = await requestJson<Record<string, unknown>>(endpoint, {
      method: 'POST',
      body: JSON.stringify(bodyPayload),
    });

    return {
      ...normalizeTranscriptComparisonResponse(data, payload.languageHint ?? payload.language),
      id: data.id ? String(data.id) : undefined,
      transcriptId: data.id ? String(data.id) : undefined,
      versionNumber: typeof data.versionNumber === 'number' ? data.versionNumber : undefined,
    };
  },

  // Clinical IE & Verification
  async extractIE(payload: {
    encounterId?: string;
    transcript?: string;
    languageCode?: string;
  }): Promise<Record<string, unknown>> {
    const endpoint = payload.encounterId
      ? `/api/v1/encounters/${encodeURIComponent(payload.encounterId)}/extract`
      : '/api/v1/ie/extract';
    return requestJson<Record<string, unknown>>(endpoint, {
      method: 'POST',
      body: JSON.stringify({
        ...(payload.transcript !== undefined ? { transcript: payload.transcript } : {}),
        ...(payload.languageCode ? { languageCode: payload.languageCode } : {}),
      }),
    });
  },

  async verifyClaims(payload: {
    encounterId?: string;
    transcript: string;
    transcriptId?: string;
    soapNote: SOAPNote;
    patientInfo?: PatientInfo;
  }): Promise<{
    evidenceSpans: EvidenceSpan[];
    safetyAlerts?: Array<Record<string, unknown>>;
    summary?: Record<string, unknown>;
  }> {
    const endpoint = payload.encounterId
      ? `/api/v1/encounters/${encodeURIComponent(payload.encounterId)}/verify`
      : '/api/v1/verify';

    return requestJson<{
      evidenceSpans: EvidenceSpan[];
      safetyAlerts?: Array<Record<string, unknown>>;
      summary?: Record<string, unknown>;
    }>(endpoint, {
      method: 'POST',
      body: JSON.stringify({
        transcript: payload.transcript,
        ...(payload.transcriptId ? { transcriptId: payload.transcriptId } : {}),
        soapNote: payload.soapNote,
        ...(payload.patientInfo ? { patientInfo: payload.patientInfo } : {}),
      }),
    });
  },

  // SOAP Draft & Versions
  async draftSOAP(payload: {
    encounterId?: string;
    patientInfo?: PatientInfo;
    transcript?: string;
    transcriptId?: string;
    audioBase64?: string;
    audioMimeType?: string;
    provider?: 'gemini' | 'qwen' | 'auto';
  }): Promise<SOAPNote> {
    if (payload.encounterId) {
      const data = await requestJson<unknown>(
        `/api/v1/encounters/${encodeURIComponent(payload.encounterId)}/generate-draft`,
        {
          method: 'POST',
          body: JSON.stringify({
            ...(payload.transcriptId ? { transcriptId: payload.transcriptId } : {}),
            ...(payload.provider ? { provider: payload.provider } : {}),
          }),
        }
      );
      return normalizeSOAPNoteResponse(data);
    }

    const data = await requestJson<unknown>('/api/v1/soap/draft', {
      method: 'POST',
      body: JSON.stringify({
        patientInfo: payload.patientInfo,
        transcript: payload.transcript,
        audioBase64: payload.audioBase64,
        audioMimeType: payload.audioMimeType,
        ...(payload.provider ? { provider: payload.provider } : {}),
      }),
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
    const data = await requestJson<unknown>(
      `/api/v1/encounters/${encodeURIComponent(encounterId)}/versions`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    return normalizeVersionRecord(data);
  },

  async patchDraftVersion(
    encounterId: string,
    versionId: string,
    payload: {
      soapNote: SOAPNote;
      expectedContentHash?: string;
    }
  ): Promise<SOAPVersionRecord> {
    const data = await requestJson<unknown>(
      `/api/v1/encounters/${encodeURIComponent(encounterId)}/versions/${encodeURIComponent(versionId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(payload),
      }
    );
    return normalizeVersionRecord(data);
  },

  async submitForReview(
    encounterId: string,
    versionId: string
  ): Promise<SOAPVersionRecord> {
    const data = await requestJson<unknown>(
      `/api/v1/encounters/${encodeURIComponent(encounterId)}/versions/${encodeURIComponent(versionId)}/submit-review`,
      {
        method: 'POST',
      }
    );
    return normalizeVersionRecord(data);
  },

  // Doctor Approval / Rejection Gate (strictly sends noteVersionId + contentHash matching server Zod schema)
  async approveEncounter(
    encounterId: string,
    payload: {
      noteVersionId?: string;
      versionId?: string;
      contentHash?: string;
      attestationNote?: string;
      comment?: string;
    }
  ): Promise<SOAPVersionRecord> {
    const noteVersionId = payload.noteVersionId || payload.versionId;
    const contentHash = payload.contentHash;
    if (!noteVersionId || !contentHash) {
      throw new ApiError(
        400,
        'noteVersionId and contentHash are required for doctor approval.',
        'APPROVAL_PARAMS_REQUIRED'
      );
    }
    const data = await requestJson<unknown>(
      `/api/v1/encounters/${encodeURIComponent(encounterId)}/approve`,
      {
        method: 'POST',
        body: JSON.stringify({
          noteVersionId,
          contentHash,
          ...(payload.attestationNote || payload.comment
            ? { attestationNote: payload.attestationNote || payload.comment }
            : {}),
        }),
      }
    );
    return normalizeVersionRecord(data);
  },

  async rejectEncounter(
    encounterId: string,
    payload: {
      reason: string;
      noteVersionId?: string;
      versionId?: string;
      contentHash?: string;
    }
  ): Promise<SOAPVersionRecord> {
    const noteVersionId = payload.noteVersionId || payload.versionId;
    const contentHash = payload.contentHash;
    if (!noteVersionId || !contentHash) {
      throw new ApiError(
        400,
        'noteVersionId and contentHash are required to return a note for correction.',
        'REJECTION_PARAMS_REQUIRED'
      );
    }
    const data = await requestJson<unknown>(
      `/api/v1/encounters/${encodeURIComponent(encounterId)}/reject`,
      {
        method: 'POST',
        body: JSON.stringify({
          noteVersionId,
          contentHash,
          reason: payload.reason,
        }),
      }
    );
    return normalizeVersionRecord(data);
  },

  // FHIR & Audit
  async exportFHIR(encounterId: string, versionId = 'latest'): Promise<Record<string, unknown>> {
    return requestJson<Record<string, unknown>>(
      `/api/v1/encounters/${encodeURIComponent(encounterId)}/versions/${encodeURIComponent(versionId)}/fhir`,
      { method: 'GET' }
    );
  },

  async listAuditEvents(
    encounterId?: string,
    clinicId = getActiveClinicId()
  ): Promise<AuditEventRecord[]> {
    const query = encounterId ? `?encounterId=${encodeURIComponent(encounterId)}` : '';
    const data = await requestJson<{ events?: AuditEventRecord[]; logs?: AuditEventRecord[] } | AuditEventRecord[]>(
      `/api/v1/clinics/${encodeURIComponent(clinicId)}/audit-logs${query}`,
      { method: 'GET' }
    );
    return Array.isArray(data) ? data : data.events || data.logs || [];
  },

  // Compatibility adapter for /api/medscribe/generate + optional v1 pipeline
  async generateSOAP(payload: GenerateSOAPRequest): Promise<SOAPNote> {
    if (payload.audioBase64) {
      assertClientAudioWithinLimit(payload.audioBase64);
    }
    if (payload.useV1Pipeline) {
      try {
        return await this.draftSOAP({
          encounterId: payload.encounterId,
          patientInfo: payload.patientInfo,
          transcript: payload.transcript,
          transcriptId: payload.transcriptId,
          audioBase64: payload.audioBase64,
          audioMimeType: payload.audioMimeType,
          provider: payload.provider,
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
