# MedScribeAI — Project Brain (Canonical Source of Truth)

> **STOP AND READ THIS FIRST (Developer B Handoff Rule):**
> Read `PROJECT_BRAIN.md` first. Then read `CHANGES.md` and every supporting document linked in Section 29. Verify this documentation against the checked-out repository. Do not start implementation until both developers agree that the project brain accurately represents the current codebase and the approved **ONLINE-ONLY** target direction.

**Last Audited:** 2026-12-03
**Approved Product Direction:** **ONLINE-ONLY APPLICATION** (offline-first, local SQLite, Tauri desktop, browser-native offline AI fallback, and zero-network operation are **LEGACY** and no longer target requirements).
**Repository URL:** https://github.com/maitray-agrawal/MedScribeAI
**Workspace Checked-Out Package Name:** `medscribe-lite` (`package.json` v`0.0.0`, `CHANGELOG.md` v`1.0.0`)

---

## Evidence Classification Legend

Every significant claim in this Project Brain and its supporting documents uses one of the following classifications:

| Label | Meaning |
|---|---|
| `VERIFIED IMPLEMENTED` | Confirmed directly in the checked-out source code (`server.ts`, `src/**`) |
| `VERIFIED BY TEST` | Confirmed by executing `npm run lint`, `npm test`, and `npm run build` |
| `PARTIALLY IMPLEMENTED` | Some implementation exists in source code, but key target behaviors are incomplete |
| `MOCKED / DEMONSTRATION ONLY` | Simulated, hardcoded, or client-only sample functionality |
| `OWNER-REPORTED` | Supplied by the project owner / prompt; not independently verifiable in this workspace |
| `PROPOSED` | Intended future target design; **not** implemented in the current repository |
| `LEGACY` | Exists in the current repository, but no longer part of the approved online-only product direction |
| `UNKNOWN` | Cannot be verified from the checked-out repository; requires external inspection or an explicit decision |

---

## 1. Executive Summary (5-Minute Project Brief)

### What MedScribeAI Does
MedScribeAI (currently packaged in code as **MedScribe Lite**) is an AI-assisted clinical documentation and safety assistant for primary care. It transforms patient demographics, manual or dictated consultation transcripts, and uploaded audio recordings into structured **SOAP notes** (Subjective, Objective, Assessment, Plan), **safety and drug-interaction alerts**, **documentation confidence scores**, **ICD-10 / CPT coding suggestions**, **printable prescription slips**, and **HL7 FHIR R4 JSON bundles**.

### Why It Exists & Problem Solved
Primary care clinics and low-resource outpatient facilities face heavy clinical documentation burdens alongside patient-safety risks (medication interactions, allergy conflicts, missing clinical follow-up details) and missed billing codes. MedScribeAI aims to reduce documentation effort while preserving clinician responsibility. Quantitative impact figures currently shown in UI/legacy docs (e.g., "40%+ consultation time lost", "12+ min saved per encounter", "15 minutes down to under 2 minutes") are **unverified marketing/target assumptions** (`MOCKED / DEMONSTRATION ONLY` / target metrics requiring formal measurement).

### Current vs. Target Snapshot

| Dimension | CURRENT Repository State | PROPOSED Target Product |
|---|---|---|
| **Connectivity Model** | Online-only Cloud workflow (`offlineLocalEngine.ts` & `languageDetector.ts` removed in A1; `localStorage` PHI removed in A2/workstream consolidation) (`VERIFIED IMPLEMENTED`) | **ONLINE-ONLY** web application backed by Neon PostgreSQL |
| **Frontend** | React 19 + TypeScript + Vite 6 + Tailwind CSS v4 (`src/api/client.ts` + `src/App.tsx` + Evidence/Billing/FHIR panels, hardened in Task A5) (`VERIFIED IMPLEMENTED`) | Preserve React + TypeScript + Vite stack with server-backed encounters & strict approval gates |
| **Backend** | Modular Express API (`server/app.ts`, `server/routes/v1/*`, OpenAPI `contracts/openapi.yaml`) + `server.ts` entrypoint + `compat.ts` v1 compatibility bridge (`VERIFIED IMPLEMENTED`) | Modular Express API with JWT auth, clinic RBAC, versioning, audit logging, and model adapters |
| **AI Generation** | Direct `@google/genai` integration & pipeline orchestrator (`server/adapters/pipelineOrchestrator.ts`) + Python stateless FastAPI (`inference/`) & 20-case safety suite (`VERIFIED IMPLEMENTED`) | Adapter layer benchmarking & serving pretrained/fine-tuned open-weight models (Whisper / IndicConformer, Qwen, XLM-R IE) |
| **Persistence** | `migrations/001..003` PostgreSQL DDL + `PgClinicalStore` (`DATABASE_URL` live execution unverified in CI/local) & `MemoryClinicalStore` (`TESTED IN-MEMORY`) | Server-side Neon PostgreSQL (`PgClinicalStore` when `DATABASE_URL` is configured) |
| **Auth & Roles** | JWT/bcrypt auth + clinic RBAC (`super_admin`, `clinic_admin`, `doctor`, `nurse`, `chw`) + doctor-only approval gate (`VERIFIED IMPLEMENTED`) | Authenticated multi-role RBAC with least-privilege clinic isolation |
| **Approval Gate** | Explicit `"AI Draft"` -> `in_review` -> Doctor Approve / Return for Correction with `noteVersionId` + `contentHash` (`VERIFIED IMPLEMENTED`) | Explicit Doctor review, edit, approval, immutable note versions, and content hashes |
| **Safety Posture** | Clinical documentation assistant; unapproved FHIR export blocked in UI & backend; no fabricated clinical facts | Hard invariant: no fabricated clinical facts, claim-level evidence grounding, editable "Verify before billing" codes |

### Team & Current Stage
- **Team:** Two primary developers — **Developer A** (Project Brain, frontend, evaluation, documentation) and **Developer B** (backend, database, auth, AI adapters), with **Workstream C** dataset & research alignment.
- **Current Development Stage:** **Canonical `main` Post-Merge Integration + Task A5 Hardening** — all approved workstreams consolidated on `main`, compatibility bridge active, frontend/API integration hardened and verified with mocked/in-memory tests.
- **Immediate Next Steps:** Address remaining Member B backend OpenAPI/compat items, provision `DATABASE_URL` (Neon) to verify live PostgreSQL migrations & persistence, execute GPU-blocked benchmarks (`CUDA` + `HF_TOKEN`), and perform dual-clinician validation on sampled `dataset_v2` records.

---

## 2. Product Vision

Build a trustworthy, **online-only**, multilingual AI-assisted clinical documentation platform where:
1. Every AI-generated clinical statement is **traceable to exact transcript evidence** (or explicitly marked missing/uncertain).
2. Clinicians remain the **sole decision-makers** through an enforced **draft -> review -> explicit approval -> immutable version** lifecycle.
3. Open-weight speech and NLP models can be benchmarked, swapped, and audited cleanly behind a **provider-independent inference adapter layer**, without expensive training from scratch.

---

## 3. Problem Statement

Primary care clinics and low-resource healthcare facilities manage high daily outpatient volumes with limited administrative support. Clinicians must simultaneously capture patient history, conduct consultations, write structured SOAP notes, cross-check allergies and drug interactions, and record ICD-10/CPT codes. MedScribeAI aims to reduce administrative documentation effort while improving clinical safety visibility and preserving full physician accountability.

> **Evidence Rule:** Any time-saving or percentage-reduction statement (such as "40% consultation time lost" or "12 minutes saved" in `LandingPage.tsx`, `ClinicAnalyticsModal.tsx`, and `project-context.md`) is **not backed by a clinical study in this repository** and must be treated as an unmeasured target requiring empirical benchmarking.

---

## 4. Product Scope and Non-Goals

### In Scope (Target Product — `PROPOSED` unless noted)
- Online web workstation for clinical consultation capture (manual text, live dictation, audio upload).
- Multilingual clinical input handling (with English, Hindi, Marathi, and Hindi-English code-switching targeted for evaluation; English + Spanish UI/prompt support `PARTIALLY IMPLEMENTED`).
- Structured SOAP note generation, clinical entity extraction, terminology normalization, and claim-level evidence verification.
- Missing-information and uncertainty flagging.
- Drug-drug, drug-condition, and allergy conflict warnings (`PARTIALLY IMPLEMENTED` deterministically for 9 curated rules).
- Documentation completeness scoring (`PARTIALLY IMPLEMENTED`).
- Editable ICD-10 / CPT billing suggestions marked "Verify before billing" (`PARTIALLY IMPLEMENTED` — read-only today).
- Doctor review, explicit approval, immutable version history, and audit logging.
- Encounter history in PostgreSQL and HL7 FHIR R4 export (`PARTIALLY IMPLEMENTED` client-side).
- Authentication, clinic tenancy, and role-based access control.

### Explicit Non-Goals
- **NOT** an autonomous diagnostic or prescribing engine; clinicians make all clinical decisions.
- **NOT** an offline-first application (`LEGACY` in current repo; slated for removal).
- **NOT** a Tauri desktop application, local SQLite production store, or zero-network browser-AI fallback (`LEGACY`).
- **NOT** a real-time multi-model training platform (prefer pretrained open-weight models first; fine-tune only when benchmark failures justify it).
- **NOT** a certified HIPAA/GDPR/DISHA-compliant medical device today (formal legal, security, and regulatory assessment is required before any real PHI use).

---

## 5. Current Implementation Summary (`VERIFIED IMPLEMENTED` / `VERIFIED BY TEST`)

What actually exists and runs in this repository today:

- **Frontend SPA (`src/App.tsx`, `src/main.tsx`, `src/index.css`):**
  - Client-side view toggle between `LandingPage` (`'landing'`) and the clinical workstation (`'workstation'`).
  - `PatientForm.tsx` for patient demographics, medical history, current medications, and allergies.
  - `TranscriptInput.tsx` supporting manual text entry, browser `SpeechRecognition` (`en-US` only), 25 MB audio file upload (base64 encoded in browser), and 6 pre-loaded synthetic scenarios (`SAMPLE_SCENARIOS` in `src/data/sampleScenarios.ts`).
  - `SOAPNoteView.tsx` + `src/components/soap-note/*` (`SOAPNoteHeader`, `SOAPNoteTabs`, `SubjectiveSection`, `ObjectiveSection`, `AssessmentSection`, `PlanSection`, `DocumentationConfidenceBadge`, `FHIRExportModal`) for viewing, inline-editing core fields/prescriptions, reading aloud via `window.speechSynthesis`, copying plain-text EHR output, and exporting FHIR R4 JSON bundles.
  - `SafetyAlertsPanel.tsx` merging backend AI alerts with deterministic alerts from `src/utils/drugInteractionChecker.ts` (`src/data/drugInteractions.ts`, 9 rules).
  - `BillingCodingPanel.tsx` supporting inline ICD-10 / CPT editing, code add/remove controls, and mandatory `"Verify before billing"` guardrail.
  - `EncounterHistoryModal.tsx` and `ClinicAnalyticsModal.tsx` backed by server API endpoints (`src/api/client.ts`), with zero patient PHI stored in browser `localStorage`; `PrintPrescriptionModal.tsx` for clinic prescription output.
  - `EvidenceTab.tsx` rendering claim-level evidence grounding, Raw vs. Normalized ASR diff inspection, and clinical safety alerts.
  - `src/i18n/` providing English (`en.ts`) and Spanish (`es.ts`) UI translations via `LanguageContext.tsx` (wired into primary workstation components, with remaining modal/landing keys tracked in technical debt).
- **Backend API (`server.ts` & `server/**`):**
  - Modular Express 4 server (`server/app.ts`, mounted via `server.ts` reading `process.env.PORT` with `dotenv`) implementing `/api/health`, `/api/medscribe/generate`, and `/api/v1/*` routes (`auth`, `patients`, `encounters`, `pipeline`, `approvals`, `exports`, `audit`, plus `server/routes/v1/compat.ts` frontend compatibility bridge).
  - OpenAPI contract in `contracts/openapi.yaml` and PostgreSQL DDL migrations in `migrations/001..003` (`PgClinicalStore` for PostgreSQL + `MemoryClinicalStore` for deterministic automated tests).
  - Stateless Python FastAPI inference service under `inference/**` and model registry manifests under `models/**`.
- **Online-Only & Approval Gate Enforcement (Tickets A1, A2, A5 & Integration Verified):**
  - `src/utils/offlineLocalEngine.ts`, `src/utils/languageDetector.ts`, and `src/__tests__/offlineLocalEngine.test.tsx` are **deleted** from the repository (`VERIFIED IMPLEMENTED`). Online failures preserve transcript & base64 audio payload and display sanitized error + retry controls without fabricating offline SOAP notes.
  - Frontend workflow enforces `"AI Draft"` -> `in_review` -> Doctor-only Approve / Return for Correction (`noteVersionId` + `contentHash`) and locks unapproved FHIR R4 export in both UI (`FHIRExportModal.tsx`) and backend (`409 NOT_APPROVED`).
- **Verification & CI:**
  - Consolidated `main` verification runs Vitest (`src/__tests__/*` + `server/__tests__/*`), `tsc --noEmit`, `npm run db:check` (`3` SQL migrations), `npm run build` (`vite build` + `esbuild server.ts`), and `python -m pytest evaluation/tests inference/tests`. Mocked/in-memory suites verify code logic; live Neon `DATABASE_URL` execution and GPU (`CUDA` + `HF_TOKEN`) runs remain unverified locally.
  - `.github/workflows/ci.yml` running CI checks on `main`.

---

## 6. Proposed Target Product (`PROPOSED`)

The target **online-only** MedScribeAI platform transforms the current single-user synthetic demo into a persistent, multi-tenant clinical documentation assistant:
- **Server-backed clinical workspace** with Neon PostgreSQL persistence, authenticated users, and clinic-level RBAC.
- **Audio & ASR pipeline** replacing client-only Web Speech / raw base64-to-Gemini coupling with benchmarked open-weight ASR (e.g., `faster-whisper` / Whisper `small` / `large-v3-turbo` / AI4Bharat IndicConformer) behind an inference adapter.
- **Structured Clinical NLP & Verification pipeline** with clinical information extraction, terminology normalization, open-weight SOAP benchmarking (Qwen2.5-1.5B QLoRA vs. Qwen3-4B-Instruct-2507), and claim-level faithfulness verification grounded to exact transcript spans.
- **Mandatory Doctor Approval Gate** separating AI-generated drafts from signed, immutable, hash-verified clinical note versions, with export restricted to approved versions (or explicitly watermarked drafts if permitted).
- **Full Audit Trail** recording generation, edits, approvals, exports, and access events.

---

## 7. PRD Summary (Current vs. Proposed)

Full specification: **[docs/PRD.md](docs/PRD.md)**.

- **Current Implemented Core:** Authenticated online-only workstation (`PatientForm` -> `TranscriptInput` -> `/api/v1/*` & `compat.ts` bridge / `/api/medscribe/generate` -> `SOAPNoteView`, `EvidenceTab`, `SafetyAlertsPanel`, `BillingCodingPanel`, `PrintPrescriptionModal`, `FHIRExportModal`) + server-backed encounter history (`EncounterHistoryModal`, `ClinicAnalyticsModal`) + static `LandingPage`.
- **Remaining Operational & Integration Gaps:**
  1. Live Neon PostgreSQL execution (`DATABASE_URL` + `npm run db:migrate`) is unverified in CI/local runs (automated backend tests use `MemoryClinicalStore`).
  2. Live Gemini / GPU open-weight inference (`CUDA` + `HF_TOKEN` for `indic-conformer-600m-multilingual` & `whisper-large-v3-turbo`) and dual-clinician validation on `dataset_v2` are unverified locally.
  3. OpenAPI spec parity (`contracts/openapi.yaml`) and audio multipart upload support (`>9 MB` raw audio base64 limit) have minor drift against `server/routes/v1/compat.ts` & `approvals.ts` (tracked for Member B).
  4. Partial i18n coverage (`en.ts`/`es.ts` keys in secondary modals/landing) and full accessibility pass remain in progress.

---

## 8. User Roles and Permissions (`VERIFIED IMPLEMENTED` Auth/RBAC vs. Target Matrix)

**Current Reality (`VERIFIED IMPLEMENTED`):** Backend JWT/bcrypt authentication (`server/routes/v1/auth.ts`, `server/services/authService.ts`) and clinic-scoped RBAC (`super_admin`, `clinic_admin`, `doctor`, `nurse`, `chw`) are implemented and integrated with `src/api/client.ts`. Only `doctor` users can execute final approval/rejection (`SOAPNoteHeader.tsx`, `server/services/approvalsService.ts`). Note: `GET /api/v1/clinics/:clinicId/audit-logs` restricts access to `super_admin` and `clinic_admin`, and frontend auth relies on in-memory bearer token state with `/api/v1/auth/me` session normalization.

**Proposed Role Hierarchy (`PROPOSED` — see [docs/PRD.md](docs/PRD.md#user-roles-and-permissions) for full matrix):**

1. **Super Admin:** Platform-level tenant/organization management, model registry oversight, system health monitoring. Restricted from viewing unconsented raw PHI outside break-glass audit rules (exact PHI access boundary: `UNKNOWN` — needs formal decision).
2. **Clinic Admin:** Clinic onboarding, staff user provisioning, clinic metadata (prescription headers), clinic-level configuration and audit review. Restricted from signing clinical notes as a physician.
3. **Doctor:** Full consultation documentation workflow — view/edit patient encounter context, trigger AI draft generation, inspect evidence and safety alerts, edit SOAP sections and billing codes, **explicitly approve/sign** SOAP notes and prescriptions, export approved records.
4. **Receptionist:** Patient registration/demographics, appointment/encounter intake, non-clinical administrative workflows. Restricted from editing/approving clinical SOAP assessments or prescriptions.
5. **Patient:** Submit pre-visit symptom/demographic intake (if enabled) and view/download permitted finalized/approved visit summaries or prescriptions. Restricted from editing clinical notes, viewing AI draft uncertainty internals, or accessing other patients' records.

---

## 9. Current Architecture (`VERIFIED IMPLEMENTED`)

Full details and diagrams: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

- **Runtime Topology:** Express API server (`server.ts` -> `server/app.ts`) serving both `/api/*` (`v1` REST API + compatibility bridge + legacy `/api/medscribe/generate`) and frontend (`Vite` middleware in dev; static `dist/` in production), plus stateless Python FastAPI inference (`inference/`).
- **Frontend State:** Local React `useState` in `src/App.tsx` + `LanguageContext.tsx` + in-memory `apiClient` bearer token and active clinic state (`medscribe_lite_language_v1` UI locale only in `localStorage`; zero encounter PHI in `localStorage`).
- **AI Call Path:** Browser `src/api/client.ts` (JSON + base64 audio / transcript / patient context) -> `server/routes/v1/*` (`pipeline.ts`, `compat.ts`, `encounters.ts`, `approvals.ts`, `exports.ts`) -> `server/adapters/pipelineOrchestrator.ts` / `@google/genai` -> `EvidenceSpan[]` + `SafetyAlert[]` + deterministic `checkDrugInteractions()`.
- **Offline Fallback Path:** **Removed (`VERIFIED IMPLEMENTED`).** Failed network/API requests surface retryable error banners and preserve user input/audio without fabricating offline SOAP notes.

### Current vs. Proposed Architecture Matrix

| Area | Current State on `main` (Verified) | Target / Operational Hardening |
|---|---|---|
| **Frontend** | React 19 + TypeScript + Vite 6 + Tailwind v4 (`VERIFIED IMPLEMENTED` — auth/encounter history, Evidence tab, Doctor approval gate, editable billing, Task A5 integration hardening) | Complete remaining modal i18n coverage & live API smoke verification |
| **Backend** | Modular Express 4 under `server/**` (`auth`, `patients`, `encounters`, `pipeline`, `approvals`, `exports`, `audit`, `compat.ts`) (`VERIFIED IMPLEMENTED`) | Align remaining `contracts/openapi.yaml` paths & multipart audio upload for `>9 MB` audio |
| **AI Generation** | Pipeline orchestrator (`server/adapters/pipelineOrchestrator.ts`), `@google/genai` + Python FastAPI (`inference/**`) (`VERIFIED IMPLEMENTED` / `NOT_EVALUATED` live GPU) | Complete GPU benchmarks (Qwen3-4B / Qwen2.5-1.5B) & live provider E2E |
| **ASR** | JSON base64 audio upload (`src/api/client.ts`), Web Speech (`en-US`), plus `ASRAdapter` (`faster-whisper` CT2 benchmarked on Colab CPU; `IndicConformer` blocked by `HF_TOKEN`) | Execute `indic-conformer-600m-multilingual` & `large-v3-turbo` on CUDA GPU with `HF_TOKEN` |
| **Language ID** | Non-blocking flag-guarded heuristic LangID behind `DEC-05` (no blocking XLS-R gate) | Keep non-blocking; validate only if real clinical audio requires routing |
| **Clinical IE** | `ClinicalIEAdapter` + deterministic normalization & safety rules (`20/20` adversarial safety suite) | Expand clinical NER validation via `medscribe.clinical_ner.v1` & `dataset_v2` |
| **Verification** | Quote/span evidence gate (missing evidence = neutral `unknown`), secondary verifier adapter, & 9-rule `drugInteractionChecker.ts` (`VERIFIED BY TEST`) | Dual-clinician review on sampled `dataset_v2` records |
| **Persistence** | `migrations/001..003` + `PgClinicalStore` + `MemoryClinicalStore` (`MemoryClinicalStore` tested; live Neon PostgreSQL `DATABASE_URL` unverified locally) | Provision Neon `DATABASE_URL` and run live `npm run db:migrate` + Postgres integration suite |
| **Authentication** | JWT/bcrypt auth (`/api/v1/auth/{login,logout,me}`) + in-memory token in `apiClient` (`VERIFIED IMPLEMENTED`) | Verify cookie/refresh lifecycle in deployed Render/Vercel environment |
| **Roles (RBAC)** | Clinic-scoped RBAC (`super_admin`, `clinic_admin`, `doctor`, `nurse`, `chw`) + doctor-only note approval (`VERIFIED IMPLEMENTED`) | Confirm audit-log role policy for `doctor` vs `clinic_admin` (`audit.ts`) |
| **Deployment** | `render.yaml`, `.env.example`, `.github/workflows/ci.yml`, `npm run build` (`dist/index.html` + `dist/server.cjs`) (`VERIFIED IMPLEMENTED`) | Live Render + Neon + Vercel deployment verification |
| **Offline Mode** | Deleted (`offlineLocalEngine.ts`, `languageDetector.ts` removed; online-only enforced) (`VERIFIED IMPLEMENTED`) | Keep permanently retired |
| **Approval & Versioning** | `AI Draft` -> `in_review` -> Doctor Approve/Reject (`noteVersionId` + `contentHash`) + approved-only FHIR export (`VERIFIED IMPLEMENTED`) | Verify PostgreSQL immutability trigger execution against live Neon instance |

---

## 10. Proposed Architecture (`PROPOSED`)

Full diagrams (target architecture, clinical data flow, AI inference pipeline, approval/version lifecycle, deployment topology): **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

- **Frontend (Vercel):** React + TypeScript + Vite SPA communicating over HTTPS with the Express API.
- **Application API (Render):** Modular Express backend owning auth, RBAC, patient/encounter CRUD, clinical workflow state machine, deterministic safety engine, note versioning, audit logging, and export orchestration.
- **Database (Neon PostgreSQL):** Primary system of record for tenants/clinics, users/roles, patients, encounters, audio metadata, transcripts, note draft/approved versions, evidence spans, safety alerts, billing codes, and immutable audit logs.
- **AI Inference Adapter Boundary:** Express calls a typed `InferenceAdapter` interface. Python FastAPI is evaluated as an optional separate inference microservice **only if** local/open-weight PyTorch/Transformers/Whisper runtime dependencies require Python hosting separate from Render's Node API (trade-off recorded in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) and [docs/DECISIONS_AND_OPEN_QUESTIONS.md](docs/DECISIONS_AND_OPEN_QUESTIONS.md)).
- **Audio / File Storage:** Dedicated object storage (e.g., S3-compatible / GCS / R2 — `UNKNOWN`, pending ADR) rather than 50 MB JSON base64 payloads or PostgreSQL blobs.

---

## 11. Current User Workflow (`VERIFIED IMPLEMENTED`)

1. User opens app -> sees `LandingPage` (`currentView === 'landing'`).
2. User clicks `"Launch Workstation"` -> enters workstation (`currentView === 'workstation'`).
3. User fills/edits `PatientForm` or selects 1 of 6 `SAMPLE_SCENARIOS` in `TranscriptInput`.
4. User types transcript, dictates via browser `SpeechRecognition` (`en-US`), or uploads an audio file (<= 25 MB).
5. User clicks `"Generate Bento SOAP Note"`:
   - If `isOfflineMode === false`: sends `POST /api/medscribe/generate` with `{ patientInfo, transcript, audioBase64, audioMimeType }`. On any HTTP/network error, **silently falls back** to `generateOfflineSOAPNote()` (`LEGACY`) and shows an error banner.
   - If `isOfflineMode === true`: waits 400ms and calls `generateOfflineSOAPNote()` locally (`LEGACY`).
6. App runs `checkDrugInteractions()` client-side and merges alerts with `soapNote.safety_alerts`.
7. UI renders `SafetyAlertsPanel`, `SOAPNoteView` (immediately badged `"Verified"` in green), and `BillingCodingPanel` (read-only).
8. Doctor can optionally click `"Edit Note"` to modify S/O/A/P text fields or prescription rows (not differential diagnoses, diagnostic tests, or billing codes).
9. User can click `"Copy for EHR"`, `"Read Aloud"`, `"Print Rx Slip"`, `"Export FHIR"` (status hardcoded `'final'`), or `"Save Record"` (saves to `localStorage` with `status: 'finalized'`).

---

## 12. Target User Workflow (`PROPOSED`)

1. Authenticated clinician/staff logs in with RBAC permissions.
2. Receptionist or Doctor creates/selects a Patient & Encounter record in PostgreSQL.
3. Consultation input is captured as manual text OR recorded/uploaded audio (stored in object storage, transcribed via ASR adapter when audio is used; manual text bypasses ASR).
4. Optional language identification (only if validated) and clinical IE + terminology normalization extract grounded clinical entities.
5. SOAP generation adapter produces a **DRAFT** SOAP note with section-level confidence, missing-information list, and claim-level transcript evidence spans.
6. Faithfulness verifier + deterministic drug/allergy engine audit the draft and highlight unsupported claims, uncertainties, and contraindications.
7. Doctor reviews evidence spans, resolves missing info / uncertainties, edits SOAP fields and billing suggestions (`"Verify before billing"`).
8. Doctor executes **Explicit Approval** -> backend creates an **immutable approved note version** with version ID, SHA-256 content hash, approver ID, timestamp, and audit log entry.
9. Further edits create a **new draft version** (`v2-draft`) rather than mutating the approved version (`v1-approved`).
10. Exports (FHIR R4 Bundle, EHR text, Printable Rx) reference the exact approved version ID and hash.

---

## 13. AI Model Strategy (`PROPOSED`)

**Core Principle:** **Pretrained open-weight models first; fine-tuning only when benchmark evaluation justifies it.** Do not train large models from scratch.

1. **Speech-to-Text (ASR):**
   - Candidates: OpenAI Whisper / `faster-whisper` (`small` as practical baseline; `large-v3-turbo` as Colab benchmark) and AI4Bharat IndicConformer for Indian languages.
   - Languages to benchmark: English, Hindi, Marathi, and Hindi-English code-switching.
   - Metrics: WER, CER, medical terminology error rate, negation preservation error rate, latency, and RAM/VRAM footprint.
   - Fine-tuning (`02_asr_whisper_lora.ipynb`, `NOT INSPECTED`) is fallback-only if zero-shot baselines (`02a_asr_zero_shot.ipynb`, `NOT INSPECTED`) fail agreed quality criteria.
2. **SOAP Generation:**
   - Benchmark existing `Qwen2.5-1.5B` QLoRA checkpoint (`OWNER-REPORTED`, `NOT INSPECTED`) vs. pretrained `Qwen3-4B-Instruct-2507` on identical test cases.
   - Evaluate: JSON schema validity, SOAP completeness, unsupported clinical claims, medication/dosage fidelity, negation preservation, missing-information handling, latency, and RAM/VRAM consumption.
3. **Language Identification Caution:**
   - Previously reviewed XLS-R report (`OWNER-REPORTED`) showed 64.63% synthetic test accuracy and only **1/39 correct Hinglish predictions**. Therefore, **do NOT make XLS-R a mandatory routing dependency** without real-audio re-evaluation.
4. **Qwen3-TTS Clarification:**
   - Qwen3-TTS is a **text-to-speech** model, NOT speech-to-text, and is **not** a core requirement for the initial MedScribeAI pipeline (optional accessibility evaluation later).
5. **Adapter Requirement:**
   - Every AI stage (ASR, optional LangID, Clinical IE, Concept Normalizer, SOAP Generator, Faithfulness Verifier) must sit behind a replaceable adapter interface.

---

## 14. Existing Model Inventory Summary

Full registry: **[docs/AI_MODEL_REGISTRY.md](docs/AI_MODEL_REGISTRY.md)**.

- **Inspected Notebooks & Drive Inventory:**
  - Committed in repo (`feature/developer-a-a1-online-only`): `notebooks/02a_asr_benchmark.ipynb`, `notebooks/02b_synthetic_asr_dataset.ipynb` (plus `03`–`06` on `work/asr-model-research` & `work/clinical-ie-verifier`).
  - Live Colab/Drive inspection (`docs/MASTER_EXECUTION_BASELINE.md` & `docs/AI_MODEL_REGISTRY.md`) verified: `vaidhya_asr/whisper_ct2_int8` (64-sample CPU eval completed in A4.4), `clinical_ie_free/best.pt` (load test passed `26.90s`, **failed 9-probe OOD synthetic-overfit gate**), `lid_xlsr_free` (`1/39` Hinglish — rejected as mandatory gate), while `large-v3-turbo`, `indic-conformer-600m-multilingual`, and `Qwen` GPU runs remain `BLOCKED` (`CUDA: False`, `HF_TOKEN` unset).
- **Verified Offline-Removal State:**
  - Cloud Gemini call (`server.ts`) — `VERIFIED IMPLEMENTED` (requires `GEMINI_API_KEY` at runtime).
  - Browser `SpeechRecognition` (`en-US`) — `VERIFIED IMPLEMENTED` (browser-dependent).
  - `offlineLocalEngine.ts` and `languageDetector.ts` — **REMOVED** (`VERIFIED IMPLEMENTED` in Ticket A1).

---

## 15. UI and Design System

Full specification: **[docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md)** (reconciling `design.md` and `ui-dna.md`).

- **Implemented Tokens (`src/index.css`):** Tailwind v4 `@theme` colors (`brand-50..700`, `clinical-subjective/objective/assessment/plan/alert/danger`), `Inter` + `JetBrains Mono` stacks, and `@layer components` classes (`.btn-primary`, `.btn-secondary`, `.btn-outline`, `.btn-danger`, `.btn-teal`, `.badge-brand`, `.badge-success`, `.badge-warning`, `.badge-danger`, `.card-base`, `.card-interactive`, `.modal-overlay`, `.modal-container`).
- **Observed Inconsistencies (`VERIFIED IMPLEMENTED`):**
  - `PlanSection.tsx` and the three legacy modals (`EncounterHistoryModal`, `ClinicAnalyticsModal`, `PrintPrescriptionModal`) use dark slate-900/950 surfaces inside an otherwise light-mode (`bg-slate-50` / `bg-white`) workstation, whereas `FHIRExportModal.tsx` uses a light modal shell with a dark code preview.
  - `App.tsx` footer, `SOAPNoteView.tsx` skeleton, `LandingPage.tsx`, and `en.ts`/`es.ts` still retain `"Gemini 3.6"` and `"Bento"` strings despite Phase 1 de-branding claims.
  - Light/dark theme switcher is **not** implemented.

---

## 16. Theme and Brand Identity

- **Brand Name in Code:** `MedScribe Lite` (`index.html`, `Header.tsx`, `LandingPage.tsx`, `server.ts`); target product identity is **MedScribeAI** (brand unification between `MedScribe Lite` and `MedScribeAI` is an open decision).
- **Palette:** Royal Blue `#2563EB` primary, Slate `#0F172A`–`#F8FAFC` neutrals, Emerald `#059669` (Objective/Success), Indigo `#4F46E5` (Assessment), Teal `#0D9488` (Plan/Modals), Amber/Orange `#D97706` / `#EA580C` (Warnings), Rose/Red `#DC2626` (Critical/Recording).
- **Proposed UI Direction (`PROPOSED`):** High-clarity clinical layout distinguishing **AI Draft** vs. **Doctor Approved**, inline evidence span popovers/highlights, clear uncertainty badges, editable billing codes with `"Verify before billing"`, and WCAG-compliant contrast.

---

## 17. Database Strategy (`VERIFIED IMPLEMENTED` Schema; Live Neon Execution Pending `DATABASE_URL`)

Full schema blueprint: **[docs/DATA_MODEL.md](docs/DATA_MODEL.md)**.

- **Implemented DDL & Store (`VERIFIED IMPLEMENTED`):** PostgreSQL schema defined in `migrations/001_initial_schema.sql`, `migrations/002_immutability_and_constraints.sql`, and `migrations/003_auth_password_nullable.sql` with `PgClinicalStore` (`server/db/`) and `MemoryClinicalStore` parity for deterministic Vitest tests. Browser `localStorage` encounter PHI has been removed.
- **Verification Boundary:** `npm run db:check` validates all 3 SQL migration files, and `MemoryClinicalStore` passes automated tests; **live Neon PostgreSQL execution (`DATABASE_URL` + `npm run db:migrate`) has NOT yet been run in CI or locally**.

---

## 18. API Strategy (`VERIFIED IMPLEMENTED`)

Full contracts: **[docs/API_CONTRACTS.md](docs/API_CONTRACTS.md)** and `contracts/openapi.yaml`.

- **Implemented Endpoints (`VERIFIED IMPLEMENTED`):**
  - Legacy preserved: `GET /api/health`, `POST /api/medscribe/generate`.
  - Versioned REST API (`/api/v1/*` + `server/routes/v1/compat.ts`): auth (`/auth/{login,logout,me}`), clinics/patients (`/clinics/:clinicId/patients`, `/patients/:patientId`), encounters (`/encounters`, `/clinics/:clinicId/encounters`, `/encounters/:id`), pipeline (`/audio/transcribe`, `/ie/extract`, `/verify`, `/soap/draft`, `/encounters/:id/{transcribe,extract,verify,generate-draft}`), approvals (`/encounters/:id/{draft,versions,approve,reject}`), FHIR export (`/encounters/:id/versions/:versionId/fhir`, `/versions/latest/fhir`), and audit logs (`/clinics/:clinicId/audit-logs`).
  - Minor OpenAPI drift between `contracts/openapi.yaml` and `compat.ts`/`approvals.ts` is documented in Task A5 handoff notes for Member B.

---

## 19. Security and Privacy

Full analysis: **[docs/SECURITY_AND_CLINICAL_SAFETY.md](docs/SECURITY_AND_CLINICAL_SAFETY.md)** & [SECURITY.md](SECURITY.md).

- **Verified Current Controls:** `GEMINI_API_KEY` server-only; `<patient_demographics>` / `<clinical_transcript>` prompt delimiters; Zod request validation + sanitized HTTP error responses (500 internal details suppressed in production/API client); JWT/bcrypt auth + clinic RBAC + doctor-only approval gate (`noteVersionId` + `contentHash`); approved-only FHIR export gate (`409 NOT_APPROVED` + modal lock); synthetic data disclaimer in `SECURITY.md`.
- **Remaining Security & Hardening Items:** Live Neon PostgreSQL TLS/migration verification pending `DATABASE_URL`; audio base64 JSON payload limit (`audioJsonLimit = 12mb` default vs UI `25 MB` upload limit); `GET /api/v1/clinics/:clinicId/audit-logs` role check (`clinic_admin`/`super_admin` vs `doctor`); `PrintPrescriptionModal` display Rx numbering; rate-limiting & deployment secret hardening on Render.
- **Compliance Posture:** HIPAA, GDPR, and Indian healthcare regulations (e.g., DPDP Act / ABDM / DISHA considerations) require formal legal, BAA, and security architecture assessment — **none are achieved automatically today**.

---

## 20. Clinical Safety Invariants (Non-Negotiable)

1. **No Fabricated Information:** Never invent symptoms, diagnoses, vitals, exam findings, medications, dosages, routes, frequencies, durations, allergies, lab values, or follow-up instructions. Missing information must remain missing.
2. **Evidence Grounding:** Every extracted/generated clinical fact in the target system must trace to transcript version, exact source quote/span, normalized value, present/absent/uncertain status, temporality, and speaker/experiencer; clinician-entered edits must be distinguished from AI-extracted facts.
3. **Uncertainty Handling:** Flag uncertain or incomplete information rather than guessing; missing evidence is not a contradiction.
4. **Doctor Approval Gate:** AI output is always a **DRAFT**. Only an authorized Doctor can approve a note, producing an immutable version with version ID, content hash, approver identity, timestamp, and audit trail. Exports must clearly bind to the exact approved version.
5. **Billing Code Guardrail:** ICD-10 / CPT codes must be editable, explicitly labelled as suggestions, and marked **"Verify before billing"**.

---

## 21. Deployment Strategy (`PROPOSED`)

Full plan: **[docs/DEPLOYMENT_PLAN.md](docs/DEPLOYMENT_PLAN.md)**.

- **Current (`VERIFIED IMPLEMENTED`):** Local execution (`npm run dev`, `npm run build && npm start`), `.github/workflows/ci.yml`, and `render.yaml` Blueprint exist in repo; live Render/Vercel/Neon deployment is unverified locally.
- **Proposed Topology:**
  - **Frontend:** Vercel (Vite static build).
  - **Application API:** Render (Express API).
  - **Database:** Neon PostgreSQL.
  - **AI Inference:** Provider-independent adapter (managed API and/or dedicated GPU/CPU inference host for open-weight models; Google Drive is **development artifact storage only**, NOT production model serving).

---

## 22. Current Remaining Limitations & Blockers (`VERIFIED` on `main`)

1. **Unverified Live PostgreSQL Persistence:** `PgClinicalStore` and `migrations/001..003` pass static checks (`npm run db:check`), but live Neon PostgreSQL execution (`DATABASE_URL`) has not been executed in this environment (automated tests use `MemoryClinicalStore` or mocks).
2. **Audio Size / Multipart Mismatch:** UI allows audio uploads up to `25 MB` (`~33 MB` base64), whereas `server/app.ts` `audioJsonLimit` defaults to `12mb` and does not yet mount multipart file uploads.
3. **Unverified GPU / Gated Benchmarks:** `ai4bharat/indic-conformer-600m-multilingual`, `whisper-large-v3-turbo`, and Qwen fine-tuning benchmarks await CUDA GPU + `HF_TOKEN`; Colab `vaidhya_asr` CPU evaluation improved dosage extraction (`22/26`) but regressed vitals (`5/25`).
4. **OpenAPI Spec Drift:** Several routes implemented in `server/routes/v1/compat.ts` and `approvals.ts` (e.g., `/api/v1/audio/transcribe`, `/api/v1/ie/extract`, `/api/v1/verify`, `/api/v1/soap/draft`, `POST /encounters/:id/versions`, `/encounters/:id/reject`) need synchronization in `contracts/openapi.yaml`.
5. **Clinician & Live E2E Validation:** Dual-clinician review on sampled `dataset_v2` records and live server+browser E2E with real `GEMINI_API_KEY` + Neon DB remain pending.
6. **Residual UI/Form Polish:** Partial i18n coverage (`en.ts`/`es.ts` keys in modals/landing) and `PatientInfo` `sex`/`gender`/`encounterType` cleanup remain low-priority debt.

---

## 23. Technical Debt (`VERIFIED` on `main`)

1. **Documentation Drift Remediation:** Ongoing reconciliation across legacy root governance docs (`prd.md`, `architecture.md`, `todo.md`) vs canonical `PROJECT_BRAIN.md` & `docs/*`.
2. **Backend Route & Contract Sync (Member B Handoff):** Align `contracts/openapi.yaml` paths, multipart/size limits for large audio files, `/encounters/:id/transcribe` `TranscriptComparison` fields, optional `patientInfo` server hydration on `/encounters/:id/verify`, and `audit-logs` role scope (`doctor` vs `clinic_admin`).
3. **Partial i18n Coverage:** Primary workstation components consume `useTranslation()`, while secondary modals and landing sections retain English defaults.
4. **Type-Shape Cleanup in `src/types.ts`:** `PatientInfo` retains backward-compatible `sex`/`gender` and optional `encounterType` aliases mapped by `server/routes/v1/patients.ts`.

---

## 24. Development Roadmap (`PROPOSED`)

Full phased plan (Phase 0 through Phase 10 with dependencies, owners, acceptance criteria, and risks): **[docs/ROADMAP.md](docs/ROADMAP.md)**.

- **Phase 0:** Repository intelligence & project brain (Active — Developer A)
- **Phase 1:** Baseline stabilization, bug fixes & backend test coverage
- **Phase 2:** Online backend modularization & Neon PostgreSQL persistence
- **Phase 3:** Authentication & configurable RBAC
- **Phase 4:** Pretrained ASR evaluation (Whisper / IndicConformer) & adapter integration
- **Phase 5:** Clinical NLP (IE, normalization) & SOAP model benchmarking (Qwen2.5 vs Qwen3)
- **Phase 6:** Claim-level evidence verification & clinical safety engine expansion
- **Phase 7:** Doctor approval workflow & immutable note versioning
- **Phase 8:** UI integration, evidence visualization & usability polish
- **Phase 9:** Approved-version FHIR R4 export, editable billing & audit logging
- **Phase 10:** Production deployment (Vercel + Render + Neon + Inference) & external demo

---

## 25. Two-Developer Responsibility Split

| Developer A (Frontend & UX Owner after Handoff) | Developer B (Backend & AI Systems Owner after Handoff) | Shared Ownership |
|---|---|---|
| React UI architecture & design system consistency | Express API modularization & OpenAPI/contract enforcement | Architecture Decision Records (ADRs) |
| Patient & Doctor dashboards + RBAC route guards | Neon PostgreSQL schema, migrations & repository layer | `src/types.ts` / shared API contract changes |
| Consultation input (text, audio capture/upload UI) | Authentication, session/JWT & RBAC middleware | End-to-end integration testing |
| SOAP editor, editable billing (`Verify before billing`), evidence span UI | Provider-independent AI adapter layer (ASR, IE, SOAP, Verifier) | Clinical safety & no-fabrication acceptance |
| Doctor review & explicit approval UI | Immutable note versioning, content hashing & audit logging | Staging & production deployment verification |
| Frontend Vitest / RTL tests & Vercel deployment | Backend/API tests, Colab/Drive checkpoint validation & Render/inference deployment | Updating `CHANGES.md` & `memory.md` |

**Collaboration Guardrail:** Do not edit the same files simultaneously. Use feature branches and reviewed pull requests for all post-handoff implementation work.

---

## 26. Open Decisions

Tracked in full in **[docs/DECISIONS_AND_OPEN_QUESTIONS.md](docs/DECISIONS_AND_OPEN_QUESTIONS.md)**:
1. Product branding unification: `MedScribeAI` vs. `MedScribe Lite`.
2. Target model serving host: Render vs. Hugging Face Endpoints / Modal / Cloud Run / Colab tunnel (temporary dev only) and FastAPI microservice boundary trade-off.
3. Audio object storage provider (S3 / R2 / GCS / Supabase Storage).
4. Auth provider selection (Auth.js / Clerk / Supabase Auth / custom JWT + sessions).
5. Verification of the 9 Google Drive notebooks and checkpoints (`OWNER-REPORTED` -> `CHECKPOINT LOAD TEST PASSED`).
6. Exact `Receptionist`, `Super Admin`, and `Patient` PHI visibility boundaries.
7. Removal timing for `offlineLocalEngine.ts` and `localStorage` encounter persistence (`LEGACY`).
8. Pricing currency/tiers (`₹` in `LandingPage.tsx` vs. `$` in legacy `prd.md`).

---

## 27. Repository Navigation

```text
MedScribeAI/
├── PROJECT_BRAIN.md              # Canonical source of truth (start here)
├── CHANGES.md                    # Current-to-target change register
├── README.md                     # Repository overview & quick start
├── SECURITY.md                   # Security policy & dated review findings
├── CHANGELOG.md                  # Historical v1.0.0 changelog
├── package.json                  # Dependencies & npm scripts
├── .env.example                  # Documented env vars (GEMINI_API_KEY, DATABASE_URL, JWT_SECRET, etc.)
├── .github/workflows/ci.yml      # GitHub Actions CI (lint, test, build)
├── render.yaml                   # Render deployment Blueprint
├── server.ts                     # Express entrypoint (mounts server/app.ts)
├── server/                       # Modular backend platform (auth, encounters, pipeline, approvals, exports, compat.ts)
├── migrations/                   # PostgreSQL migrations 001..003 (immutability triggers & schema)
├── contracts/openapi.yaml        # OpenAPI 3.1.0 specification
├── inference/                    # Stateless Python FastAPI inference service + tests
├── models/                       # Model registry & adapter manifests
├── docs/                         # Detailed supporting architecture & product docs
│   ├── PRD.md
│   ├── ARCHITECTURE.md
│   ├── DESIGN_SYSTEM.md
│   ├── AI_MODEL_REGISTRY.md
│   ├── API_CONTRACTS.md
│   ├── DATA_MODEL.md
│   ├── SECURITY_AND_CLINICAL_SAFETY.md
│   ├── DEVELOPMENT_WORKFLOW.md
│   ├── DEPLOYMENT_PLAN.md
│   ├── ROADMAP.md
│   └── DECISIONS_AND_OPEN_QUESTIONS.md
├── src/
│   ├── App.tsx                   # Root SPA state & workstation/landing router
│   ├── api/client.ts             # Hardened REST client (JSON base64 audio, auth, encounters, approvals, FHIR)
│   ├── types.ts                  # Shared TypeScript domain interfaces
│   ├── index.css                 # Tailwind v4 @theme tokens & component classes
│   ├── components/               # Top-level UI panels, LandingPage, EvidenceTab & modals
│   │   └── soap-note/            # Modular SOAP sections, confidence badge & approved-gated FHIR modal
│   ├── data/                     # Curated drug interaction rules & 6 sample scenarios
│   ├── i18n/                     # EN/ES translation context & locale dictionaries
│   ├── utils/                    # Drug interaction checker & HL7 FHIR R4 converter (offline/langDetector deleted in A1)
│   └── __tests__/                # Frontend unit & A5 API integration Vitest suites
├── evaluation/                   # Python ASR benchmark, A4.3 audit, dataset_v2, NER v1 schema & pytest suites
├── notebooks/                    # Reproducible Colab notebooks (02a–06)
└── [Historical Governance Docs]  # prd.md, architecture.md, design.md, ui-dna.md,
                                  # project-context.md, rules.md, phases.md,
                                  # dependency-lockbase.md, system-instructions.md,
                                  # todo.md, memory.md (append-only)
```

---

## 28. Verified Commands

Executed and verified on consolidated `main` (2026-12-04, `VERIFIED BY TEST` — note: backend/frontend tests use `MemoryClinicalStore` and mocked `fetch`; live Neon `DATABASE_URL` and GPU runs remain unverified locally):

| Command | Underlying Script | Scope & Verification Boundary |
|---|---|---|
| `npm run lint` | `tsc --noEmit` | TypeScript compilation across frontend & backend |
| `npm run db:check` | `tsx server/db/migrate.ts --check` | Static SQL check for `migrations/001..003` (live Postgres not executed) |
| `npm test` | `vitest run` | All frontend + backend suites (`MemoryClinicalStore` / mocked `fetch`) |
| `python -m pytest evaluation/tests inference/tests -v` | `pytest` | Python evaluation & stateless FastAPI inference unit suites |
| `npm run build` | `vite build && esbuild server.ts --bundle --platform=node --format=cjs --packages=external --sourcemap --outfile=dist/server.cjs` | Frontend Vite bundle (`dist/`) + backend Node bundle (`dist/server.cjs`) |

Runtime commands (documented in `package.json`, not kept running as daemon during audit):
- `npm run dev` -> `tsx server.ts` (starts Express + Vite middleware; reads `process.env.PORT || 3000`)
- `npm start` -> `node dist/server.cjs` (requires `NODE_ENV=production` to serve `dist/` static files)

---

## 29. References to Supporting Documents

- **[CHANGES.md](CHANGES.md)** — Mandatory current-to-target change register and change history.
- **[docs/PRD.md](docs/PRD.md)** — Product Requirements Document (current vs. proposed roles, workflows, functional & non-functional requirements).
- **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** — Current vs. proposed technical architecture, trade-offs, and 6 Mermaid diagrams.
- **[docs/DESIGN_SYSTEM.md](docs/DESIGN_SYSTEM.md)** — Verified current UI/CSS tokens, component inventory, and proposed UX enhancements.
- **[docs/AI_MODEL_REGISTRY.md](docs/AI_MODEL_REGISTRY.md)** — Complete AI/ML model inventory, readiness labels, and benchmarking strategy.
- **[docs/API_CONTRACTS.md](docs/API_CONTRACTS.md)** — Verified current endpoints and proposed v1 API contracts.
- **[docs/DATA_MODEL.md](docs/DATA_MODEL.md)** — Current TypeScript/`localStorage` shapes vs. proposed Neon PostgreSQL schema.
- **[docs/SECURITY_AND_CLINICAL_SAFETY.md](docs/SECURITY_AND_CLINICAL_SAFETY.md)** — Security audit, PHI/compliance posture, and non-negotiable clinical safety invariants.
- **[docs/DEVELOPMENT_WORKFLOW.md](docs/DEVELOPMENT_WORKFLOW.md)** — Two-developer collaboration rules, branching, testing, and session lifecycle.
- **[docs/DEPLOYMENT_PLAN.md](docs/DEPLOYMENT_PLAN.md)** — Current local runtime vs. proposed Vercel + Render + Neon + Inference topology.
- **[docs/ROADMAP.md](docs/ROADMAP.md)** — Phased execution roadmap (Phases 0–10).
- **[docs/DECISIONS_AND_OPEN_QUESTIONS.md](docs/DECISIONS_AND_OPEN_QUESTIONS.md)** — ADRs and unresolved technical/product decisions.

---

## Glossary

- **ASR (Automatic Speech Recognition):** Technology that converts spoken consultation audio into written text transcripts.
- **WER (Word Error Rate):** ASR accuracy metric measuring word-level substitutions, deletions, and insertions against a reference transcript (lower is better).
- **CER (Character Error Rate):** Character-level edit-distance metric useful for multilingual, Hindi/Marathi, and code-switched scripts.
- **NER (Named Entity Recognition):** NLP task extracting structured clinical entities (symptoms, medications, dosages, allergies, vitals) from text.
- **NLP (Natural Language Processing):** Computational methods for analyzing, structuring, and verifying human clinical language.
- **LLM (Large Language Model):** Foundation language model used for structured extraction, summarization, or SOAP synthesis.
- **SOAP:** Standard clinical progress-note structure comprising **Subjective**, **Objective**, **Assessment**, and **Plan**.
- **FHIR R4:** HL7 Fast Healthcare Interoperability Resources Release 4 standard for exchanging healthcare records as structured JSON/XML bundles.
- **ICD-10:** International Classification of Diseases, 10th Revision, used for standardized diagnostic coding.
- **CPT:** Current Procedural Terminology codes used for outpatient evaluation/management and procedural billing.
- **RBAC (Role-Based Access Control):** Authorization model restricting actions and data visibility by assigned user role.
- **PHI (Protected Health Information):** Individually identifiable health information subject to privacy and security regulations.
- **Evidence Grounding:** Linking each generated clinical claim back to exact source transcript spans, transcript version, status (present/absent/uncertain), and temporality.
- **Note Versioning:** Tracking distinct draft and immutable doctor-approved versions of a clinical note with version IDs, content hashes, and approval metadata.
- **Inference Adapter:** Provider-independent interface decoupling application business logic from specific AI backends (Gemini, Whisper, Qwen, XLM-R).
- **Model Registry:** Inventory tracking model identifiers, base architectures, checkpoints, readiness states, licenses, and benchmark evaluations.
