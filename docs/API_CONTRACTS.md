# API Contracts (`docs/API_CONTRACTS.md`)

> **Canonical Reference:** [PROJECT_BRAIN.md](../PROJECT_BRAIN.md) | **Change Register:** [CHANGES.md](../CHANGES.md)

---

## PART A — CURRENT IMPLEMENTED API (`VERIFIED IMPLEMENTED`)

Source file: [server.ts](../server.ts) (Express 4, `express.json({ limit: '50mb' })`, hardcoded `PORT = 3000`).
**Authentication:** None. **Rate Limiting:** None. **Schema Validation:** Manual presence check only.

### 1. `GET /api/health` (`VERIFIED IMPLEMENTED`)
- **Request:** No parameters.
- **Response (`200 OK`):**
  ```json
  {
    "status": "ok",
    "app": "MedScribe Lite"
  }
  ```

### 2. `POST /api/medscribe/generate` (`VERIFIED IMPLEMENTED`)
- **Request Body (`application/json`):**
  ```json
  {
    "patientInfo": {
      "name": "string",
      "age": "number | string",
      "sex": "Male | Female | Other | string",
      "medicalHistory": "string (optional)",
      "currentMedications": "string (optional)",
      "knownAllergies": "string (optional)",
      "encounterType": "string (optional)",
      "clinicLocation": "string (optional)"
    },
    "transcript": "string (optional if audioBase64 provided)",
    "audioBase64": "string (optional if transcript provided)",
    "audioMimeType": "string (optional; defaults to 'audio/webm' on server)"
  }
  ```
- **Validation (`server.ts` lines 42–46):** Returns `400 Bad Request` (`{ "error": "Either consultation transcript text or audio input is required." }`) only when both `transcript` and `audioBase64` are falsy.
- **Success Response (`200 OK`):** Returns raw parsed JSON from `gemini-3.6-flash` intended to conform to `SOAPNote` ([src/types.ts](../src/types.ts)):
  - `subjective`: `{ chief_complaint, history_of_present_illness, review_of_systems?, current_medications[], allergies[] }`
  - `objective`: `{ vital_signs, physical_exam, labs_and_imaging }`
  - `assessment`: `{ primary_diagnosis, differential_diagnoses[], clinical_summary }`
  - `plan`: `{ prescriptions: [{ medication, dosage, frequency, instructions }], diagnostic_tests_ordered[], patient_education, follow_up }` *(Note: `server.ts` prompt schema does NOT request `duration`, whereas `src/types.ts` and `fhirConverter.ts` reference `rx.duration?`)*
  - `billing_suggestions`: `{ icd_10_codes: [{ code, description, confidence }], cpt_codes: [{ code, description, rationale }] }`
  - `safety_alerts`: `[{ type, severity, message }]`
  - `meta`: `{ uncertainty_flagged, time_saved_estimate_minutes }`
  - `documentation_confidence`: `{ overall_score, subjective, objective, assessment, plan }`
- **Error Response (`500 Internal Server Error`):**
  ```json
  {
    "error": "Failed to generate SOAP note from clinical transcript.",
    "details": "<err.message or String(err)>"
  }
  ```
  *(Security Note: `details` currently exposes `err?.message` to the HTTP client.)*

### 3. Unimplemented Frontend Reference
- `LandingPage.tsx` includes a "Request Early Access" form that sets local React state `isSubmitted = true` and explicitly notes: *"Front-end demo form — backend API endpoint integration flagged for Phase 4 follow-up."*

---

## PART B — PROPOSED TARGET API (`PROPOSED` — Versioned `/api/v1`)

All clinical endpoints below are **PROPOSED** and require authentication + clinic-scoped RBAC.

### 1. Authentication & Session
- `POST /api/v1/auth/login` — Authenticate user, issue session/token.
- `POST /api/v1/auth/logout` — Revoke session/token.
- `GET /api/v1/auth/me` — Return current user profile, clinic memberships, and role permissions.

### 2. Clinic & User Administration (Super Admin / Clinic Admin)
- `GET / PATCH /api/v1/clinics/:clinicId` — Clinic profile and prescription header metadata.
- `GET / POST / PATCH /api/v1/clinics/:clinicId/users` — Staff provisioning and role assignment.

### 3. Patients & Encounters
- `GET / POST /api/v1/clinics/:clinicId/patients` — Search & register patients.
- `GET / PATCH /api/v1/patients/:patientId` — Read/update patient demographics & baseline history.
- `GET / POST /api/v1/clinics/:clinicId/encounters` — List/filter encounters or start a new encounter (`status: 'intake'`).
- `GET /api/v1/encounters/:encounterId` — Fetch encounter, latest draft/approved version, evidence spans, alerts, and version list.

### 4. Audio Upload, ASR & AI Pipeline
- `POST /api/v1/encounters/:encounterId/audio/upload-url` — Issue presigned object-storage upload URL (with MIME & size limits).
- `POST /api/v1/encounters/:encounterId/transcribe` — Run `ASRAdapter` on uploaded audio, persist immutable `transcript_vN` (manual transcript entry saves `transcript_vN` directly and bypasses ASR).
- `POST /api/v1/encounters/:encounterId/generate-draft` — Run `ClinicalIEAdapter` -> `ConceptNormalizerAdapter` -> `SOAPGeneratorAdapter` -> `FaithfulnessVerifierAdapter` -> server `drugInteractionChecker`, saving a **DRAFT** version (`status: 'draft'`), `clinical_evidence_spans`, `safety_alerts`, `billing_suggestions`, and `model_runs` telemetry.

### 5. Doctor Review, Editing, Approval & Versioning
- `PATCH /api/v1/encounters/:encounterId/draft` — Doctor edits SOAP fields, prescriptions, or billing codes (`Verify before billing`); preserves author provenance (`clinician_edited` vs `ai_extracted`). If current note is already approved, spawns a **new draft version** (`vN+1-draft`) without modifying `vN`.
- `POST /api/v1/encounters/:encounterId/approve` — Doctor explicitly approves & signs the active draft -> transitions version to immutable `status: 'approved'`, computes SHA-256 content hash, records `approved_by`, `approved_at`, and writes an `audit_logs` event.
- `GET /api/v1/encounters/:encounterId/versions` — List all draft and approved versions with hashes and timestamps.

### 6. Exports & Audit
- `GET /api/v1/encounters/:encounterId/versions/:versionId/fhir` — Generate/return HL7 FHIR R4 Bundle **only when `version.status === 'approved'`** (logs export event in `audit_logs`).
- `GET /api/v1/clinics/:clinicId/audit-logs` — Paginated audit trail for Clinic Admin / Super Admin.
- `GET /api/v1/health` — Liveness probe; `GET /api/v1/ready` — Readiness probe (DB + inference connectivity).

---

## PART C — AI Inference Adapter Interface (`PROPOSED`)

TypeScript boundary isolating Express from Gemini, FastAPI, or hosted open-weight models:

```typescript
export interface ASRAdapter {
  transcribe(input: { audioUrl: string; mimeType: string; languageHint?: string }): Promise<{
    rawText: string;
    detectedLanguage?: string;
    modelId: string;
    latencyMs: number;
  }>;
}

export interface SOAPGeneratorAdapter {
  generateDraft(input: {
    patientContext: PatientInfo;
    transcriptText: string;
    extractedEntities?: unknown;
  }): Promise<{
    soapNote: SOAPNote;
    modelId: string;
    promptVersion: string;
    latencyMs: number;
  }>;
}

export interface FaithfulnessVerifierAdapter {
  verify(input: { transcriptText: string; soapNote: SOAPNote }): Promise<{
    evidenceSpans: Array<{
      claimPath: string;
      claimText: string;
      sourceQuote: string | null;
      startOffset: number | null;
      endOffset: number | null;
      status: 'supported' | 'uncertain' | 'unsupported';
      temporality?: 'current' | 'past' | 'planned' | 'unknown';
    }>;
    modelId: string;
    latencyMs: number;
  }>;
}
```
