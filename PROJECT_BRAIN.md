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
| **Connectivity Model** | Online-only Cloud Gemini (`offlineLocalEngine.ts` & `languageDetector.ts` removed in Ticket A1) (`VERIFIED IMPLEMENTED`); `localStorage` PHI removed in `work/frontend-clinical-workflow` | **ONLINE-ONLY** web application backed by Neon PostgreSQL (`PROPOSED` / in `work/*` branches) |
| **Frontend** | React 19 + TypeScript + Vite 6 + Tailwind CSS v4 (`VERIFIED IMPLEMENTED`) | Preserve React + TypeScript + Vite stack (`work/frontend-clinical-workflow`: AI Draft / Approve gate, Evidence tab, light surfaces) |
| **Backend** | `feature/developer-a-a1-online-only`: `server.ts` (2 routes); `work/backend-clinical-platform`: modular `/api/v1/*` + OpenAPI (`27` paths) + Neon DDL | Modular Express API with auth, RBAC, versioning, audit logging, and model adapters |
| **AI Generation** | Direct `@google/genai` call in `server.ts` (`feature/*`); Python adapters & 20-case safety suite in `work/asr-model-research` & `work/clinical-ie-verifier` | Adapter layer benchmarking pretrained open-weight models (Whisper / IndicConformer, Qwen3-4B / Qwen2.5-1.5B, XLM-R IE) |
| **Persistence** | `feature/*`: browser `localStorage` (`LEGACY`); `work/backend-clinical-platform` & `work/frontend-clinical-workflow`: server-backed Neon PostgreSQL schema & API client | Server-side Neon PostgreSQL (`PROPOSED`, awaiting `DATABASE_URL`) |
| **Auth & Roles** | `feature/*`: absent; `work/backend-clinical-platform`: JWT/bcrypt auth + clinic RBAC (`doctor`/`nurse`/`chw`/`admin`) | Authenticated multi-role RBAC with least-privilege clinic isolation |
| **Approval Gate** | `feature/*` baseline: premature `"Verified"` badge; `work/frontend-clinical-workflow` + `work/backend-clinical-platform`: explicit `"AI Draft"` -> `in_review` -> Doctor Approve & immutable version trigger | Explicit Doctor review, edit, approval, immutable note versions, and content hashes |
| **Safety Posture** | Clinical documentation assistant; NOT an autonomous diagnostic or prescribing system | Hard invariant: no fabricated clinical facts, claim-level evidence grounding, editable "Verify before billing" codes |

### Team & Current Stage
- **Team:** Two primary developers — **Developer A** (Project Brain, frontend, evaluation, documentation) and **Developer B** (backend, database, auth, AI adapters), with **Workstream C** dataset & research alignment.
- **Current Development Stage:** **Post-A4.3 Master Execution Cycle** across 5 independently tested `work/*` branches atop baseline `feature/developer-a-a1-online-only` (`6268cb7` / `e710cbd`).
- **Immediate Next Steps:** Review and merge verified `work/*` branches into integration branch, provision `DATABASE_URL` (Neon), execute GPU-blocked benchmarks (`CUDA` + `HF_TOKEN`), and perform dual-clinician validation on sampled `dataset_v2` records.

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
  - `BillingCodingPanel.tsx` rendering read-only ICD-10 and CPT suggestions with copy-to-clipboard.
  - `EncounterHistoryModal.tsx`, `ClinicAnalyticsModal.tsx`, and `PrintPrescriptionModal.tsx` backed by `localStorage` (`medscribe_lite_encounters_v1`).
  - `src/i18n/` providing English (`en.ts`) and Spanish (`es.ts`) UI translations via `LanguageContext.tsx` (wired into `Header`, `PatientForm`, `TranscriptInput`, and `SOAPNoteHeader`, but **not** wired into all remaining components).
- **Backend API (`server.ts`):**
  - Express 4 server on hardcoded `PORT = 3000` (does **not** read `process.env.PORT` and does **not** import `dotenv`, despite `dotenv` being in `package.json`).
  - `GET /api/health` returning `{ status: 'ok', app: 'MedScribe Lite' }`.
  - `POST /api/medscribe/generate` calling `@google/genai` (`gemini-3.6-flash`, `temperature: 0.1`, `responseMimeType: 'application/json'`) with `<patient_demographics>` and `<clinical_transcript>` boundary tags and optional inline `audioBase64`.
- **Online-Only Mode Enforcement (Ticket A1 Verified):**
  - `src/utils/offlineLocalEngine.ts`, `src/utils/languageDetector.ts`, and `src/__tests__/offlineLocalEngine.test.tsx` are **deleted** from the repository (`VERIFIED IMPLEMENTED`). Online failures show `#error-banner` + `#btn-retry-generate` while preserving transcript & audio payload without fabricating offline SOAP notes.
- **Verification & CI:**
  - On baseline `feature/developer-a-a1-online-only`: `6` Vitest files (`41/41` tests) + `3` Python evaluation suites (`17/17` tests in `evaluation/tests/`), `tsc --noEmit` (0 errors), and `npm run build` (`VERIFIED BY TEST`).
  - Independent `work/*` branches add: `work/backend-clinical-platform` (`7` Vitest files / `43/43` tests), `work/frontend-clinical-workflow` (`7` Vitest files / `47/47` tests), `work/asr-model-research` (`21/21` pytest), `work/clinical-ie-verifier` (`21/21` pytest + `20/20` safety regression cases), and `work/dataset-and-research` (`20/20` pytest incl. `dataset_v2.py`).
  - `.github/workflows/ci.yml` running `npm ci`, `npm run lint`, `npm run test`, `npm run build` on `main`.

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

- **Current Implemented Core:** Single-session workstation (`PatientForm` -> `TranscriptInput` -> `POST /api/medscribe/generate` or `offlineLocalEngine` -> `SOAPNoteView`, `SafetyAlertsPanel`, `BillingCodingPanel`, `PrintPrescriptionModal`, `FHIRExportModal`) + `localStorage` history/analytics + static `LandingPage`.
- **Major Gaps vs. Target PRD:**
  1. Offline mode and `localStorage` persistence must be retired in favor of online PostgreSQL persistence.
  2. Authentication, clinic workspaces, and 5-role RBAC (`PROPOSED`) do not exist.
  3. Doctor approval gate, immutable versioning, content hashes, and audit logs (`PROPOSED`) do not exist; current UI prematurely displays `"Verified"` and `"Physician Approved"`.
  4. Claim-level evidence grounding (exact transcript quotes/spans, present/absent/uncertain status, temporality) does not exist.
  5. Multilingual ASR/NLP evaluation for English, Hindi, Marathi, and Hinglish code-switching is not yet implemented (`server.ts` relies solely on Gemini prompt instructions; `offlineLocalEngine.ts` is English-only).
  6. Billing codes are not editable and lack the mandatory `"Verify before billing"` warning.

---

## 8. User Roles and Permissions (`PROPOSED` — None Implemented Today)

**Current Reality (`VERIFIED IMPLEMENTED`):** There is **no authentication, no login screen, and no role enforcement** in the codebase. Anyone opening the app can edit patient info, generate notes, edit notes, save to `localStorage`, print prescriptions, and export FHIR bundles. `LandingPage.tsx` contains a role `<select>` in a non-persisted demo lead form only.

**Proposed Role Hierarchy (`PROPOSED` — see [docs/PRD.md](docs/PRD.md#user-roles-and-permissions) for full matrix):**

1. **Super Admin:** Platform-level tenant/organization management, model registry oversight, system health monitoring. Restricted from viewing unconsented raw PHI outside break-glass audit rules (exact PHI access boundary: `UNKNOWN` — needs formal decision).
2. **Clinic Admin:** Clinic onboarding, staff user provisioning, clinic metadata (prescription headers), clinic-level configuration and audit review. Restricted from signing clinical notes as a physician.
3. **Doctor:** Full consultation documentation workflow — view/edit patient encounter context, trigger AI draft generation, inspect evidence and safety alerts, edit SOAP sections and billing codes, **explicitly approve/sign** SOAP notes and prescriptions, export approved records.
4. **Receptionist:** Patient registration/demographics, appointment/encounter intake, non-clinical administrative workflows. Restricted from editing/approving clinical SOAP assessments or prescriptions.
5. **Patient:** Submit pre-visit symptom/demographic intake (if enabled) and view/download permitted finalized/approved visit summaries or prescriptions. Restricted from editing clinical notes, viewing AI draft uncertainty internals, or accessing other patients' records.

---

## 9. Current Architecture (`VERIFIED IMPLEMENTED`)

Full details and diagrams: **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**.

- **Runtime Topology:** Single Node.js/Express process (`server.ts`, port `3000` hardcoded) serving both the API (`/api/*`) and the frontend (Vite middleware in dev; static `dist/` in production).
- **Frontend State:** Local React `useState` in `src/App.tsx` + `LanguageContext.tsx` + browser `localStorage` (`medscribe_lite_encounters_v1` and `medscribe_lite_language_v1`).
- **AI Call Path:** Browser `fetch('/api/medscribe/generate')` -> `server.ts` -> `@google/genai` (`gemini-3.6-flash`) -> JSON parsing -> React state -> deterministic `checkDrugInteractions()` merge.
- **Fallback Path (`LEGACY`):** Explicit header toggle (`isOfflineMode`) or `catch` block in `App.tsx` invokes `generateOfflineSOAPNote()` directly in the browser.

### Current vs. Proposed Architecture Matrix

| Area | Current State (Verified) | Proposed State (`PROPOSED`) |
|---|---|---|
| **Frontend** | React 19 + TypeScript + Vite 6 + Tailwind v4 (`VERIFIED IMPLEMENTED`) | Preserve React + TypeScript + Vite stack; add auth, evidence UI, approval workflow |
| **Backend** | Express 4 in `server.ts` with 2 routes (`VERIFIED IMPLEMENTED`) | Preserve Express as modular application API (routes, services, middleware, DB pool) |
| **AI Generation** | Hardcoded `@google/genai` `gemini-3.6-flash` (`VERIFIED IMPLEMENTED`) | Provider-independent Model Adapter layer; benchmark Qwen2.5-1.5B QLoRA vs. Qwen3-4B-Instruct-2507 (with Gemini as optional/reference adapter) |
| **ASR** | Browser Web Speech (`en-US`) + 25 MB base64 audio sent inline to Gemini (`VERIFIED IMPLEMENTED`) | Dedicated ASR adapter benchmarking `faster-whisper` (`small`, `large-v3-turbo`) and AI4Bharat IndicConformer |
| **Language ID** | UI Spanish keyword regex (`languageDetector.ts`) (`VERIFIED IMPLEMENTED`); XLS-R notebook (`OWNER-REPORTED`, not in repo) | Optional only if real-audio evaluation justifies; do NOT make XLS-R a mandatory routing dependency |
| **Clinical IE** | Implicit in Gemini JSON prompt or regex rules in `offlineLocalEngine.ts` (`VERIFIED IMPLEMENTED`) | Validate Drive XLM-R checkpoint or structured prompt/extractor behind IE adapter |
| **Verification** | Prompt guardrails + 9-rule `drugInteractionChecker.ts` + self-reported `documentation_confidence` (`VERIFIED IMPLEMENTED`) | Independent claim-level faithfulness & evidence verification against transcript spans |
| **Persistence** | Browser `localStorage` (`medscribe_lite_encounters_v1`) (`VERIFIED IMPLEMENTED`, `LEGACY`) | Server-side Neon PostgreSQL (`PROPOSED`) |
| **Authentication** | None (`VERIFIED IMPLEMENTED`) | Secure token/session authentication (`PROPOSED`) |
| **Roles (RBAC)** | None (`VERIFIED IMPLEMENTED`) | Configurable RBAC: Super Admin, Clinic Admin, Doctor, Receptionist, Patient (`PROPOSED`) |
| **Deployment** | Local dev/Node server; no Vercel/Render/Neon config in repo (`VERIFIED IMPLEMENTED`) | Vercel (Frontend) + Render (Express API) + Neon (PostgreSQL) + separately selected inference host (`PROPOSED`) |
| **Offline Mode** | `offlineLocalEngine.ts`, header toggle, automatic fallback (`VERIFIED IMPLEMENTED`, `LEGACY`) | Remove from target online-only product (`PROPOSED`) |
| **Approval & Versioning** | None — immediate `"Verified"` badge & `"finalized"` save (`VERIFIED IMPLEMENTED` gap) | Draft -> Review -> Explicit Doctor Approval -> Immutable version + content hash (`PROPOSED`) |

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

## 17. Database Strategy (`PROPOSED`)

Full schema blueprint: **[docs/DATA_MODEL.md](docs/DATA_MODEL.md)**.

- **Current (`LEGACY`):** Zero server database; encounters stored in browser `localStorage` (`medscribe_lite_encounters_v1`) as `EncounterRecord[]`.
- **Target (`PROPOSED`):** **Neon PostgreSQL** (online-only; local SQLite rejected per online-only direction). Core proposed tables: `organizations`, `clinics`, `users`, `patients`, `encounters`, `audio_assets`, `transcripts`, `soap_note_versions`, `clinical_evidence_spans`, `safety_alerts`, `billing_suggestions`, `audit_logs`, `model_runs`.

---

## 18. API Strategy (`VERIFIED IMPLEMENTED` vs `PROPOSED`)

Full contracts: **[docs/API_CONTRACTS.md](docs/API_CONTRACTS.md)**.

- **Current (`VERIFIED IMPLEMENTED`):**
  - `GET /api/health`
  - `POST /api/medscribe/generate` (`{ patientInfo, transcript, audioBase64, audioMimeType }` -> `SOAPNote` JSON)
- **Target (`PROPOSED`):** Versioned REST API (`/api/v1/...`) covering auth, clinic/user management, patient & encounter CRUD, audio upload URLs, ASR & clinical generation jobs, draft editing, explicit approval/versioning, audit log queries, and FHIR R4 export of approved versions.

---

## 19. Security and Privacy

Full analysis: **[docs/SECURITY_AND_CLINICAL_SAFETY.md](docs/SECURITY_AND_CLINICAL_SAFETY.md)** & [SECURITY.md](SECURITY.md).

- **Verified Current Controls:** `GEMINI_API_KEY` server-only in `server.ts`; `<patient_demographics>` / `<clinical_transcript>` prompt delimiters; synthetic data disclaimer in `SECURITY.md`.
- **Verified Current Gaps:** `server.ts` returns `err?.message` in HTTP 500 `details`; no auth/RBAC; no rate limiting; no input validation library (e.g., Zod); no encryption at rest for browser `localStorage`; `PrintPrescriptionModal` uses `Math.random()` for `Rx #`; `dotenv` is not loaded in `server.ts`.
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

- **Current:** Local execution only (`npm run dev` -> `tsx server.ts`; `npm run build && npm start` -> `node dist/server.cjs`). No deployment manifests exist in the repo.
- **Proposed Topology:**
  - **Frontend:** Vercel (Vite static build).
  - **Application API:** Render (Express API).
  - **Database:** Neon PostgreSQL.
  - **AI Inference:** Provider-independent adapter (managed API and/or dedicated GPU/CPU inference host for open-weight models; Google Drive is **development artifact storage only**, NOT production model serving).

---

## 22. Current Limitations (`VERIFIED IMPLEMENTED`)

1. No user authentication, session management, or RBAC.
2. No server-side database or cross-device persistence (`localStorage` only).
3. No doctor approval workflow; `"Verified"` and `"Physician Approved"` labels appear on unreviewed AI output.
4. No claim-level transcript quotes/spans or faithfulness verification.
5. Offline local engine (`offlineLocalEngine.ts`) only matches 4 hardcoded condition branches via English keyword checks.
6. Web Speech dictation hardcoded to `en-US`; audio upload sends up to 25 MB base64 inside a 50 MB JSON body directly to Gemini.
7. `BillingCodingPanel.tsx` is read-only and lacks `"Verify before billing"`.
8. `AssessmentSection.tsx` cannot inline-edit `differential_diagnoses`; `PlanSection.tsx` cannot inline-edit `diagnostic_tests_ordered` or `rx.duration`.
9. `fhirConverter.ts` outputs `for undefined.` when `rx.duration` is omitted by Gemini (`server.ts` prompt schema omits `duration`), and hardcodes `Composition.status = 'final'`.
10. `LandingPage.tsx` Request Access form does not call any backend endpoint.
11. Zero backend route integration tests (`server.ts` has no automated tests in `src/__tests__/`).
12. Colab notebooks and trained model weights are absent from the checked-out GitHub repository.

---

## 23. Technical Debt (`VERIFIED IMPLEMENTED`)

1. **Documentation & Brand Drift:** `prd.md`, `architecture.md`, `README.md`, `todo.md`, and `memory.md` contain contradictions with actual code (pricing `$` vs `₹`, 5 vs 6 scenarios, pre-refactor line counts in `architecture.md`, residual `Gemini 3.6` / `Bento` / `aistudio-build` strings).
2. **`server.ts` Configuration Debt:** Hardcoded `PORT = 3000`, `dotenv` imported nowhere, `model: 'gemini-3.6-flash'` hardcoded, inline `systemInstruction` string, `err?.message` leaked in 500 response, no request schema validation.
3. **Partial i18n Coverage:** Only 4 components (`Header`, `PatientForm`, `TranscriptInput`, `SOAPNoteHeader`) consume `useTranslation()`, even though `en.ts` and `es.ts` define keys for `safetyPanel`, `billingPanel`, `modals`, `landing`, `banner`, `emptyState`, `footer`.
4. **Dark/Light Surface Inconsistency:** `PlanSection` and 3 modals use dark `slate-900` cards while the rest of the workstation is light `slate-50`/`white`.
5. **Type-Shape Drift in `src/types.ts`:** `PatientInfo` defines both `sex` and `gender`, and `encounterType` is in `types.ts` and `sampleScenarios.ts` but absent from `PatientForm.tsx`.
6. **Legacy Offline Footprint:** `isOfflineMode`, `offlineLocalEngine.ts`, and silent catch-fallback in `App.tsx` conflict with the online-only product direction.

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
├── .env.example                  # Documented env vars (GEMINI_API_KEY, APP_URL)
├── .github/workflows/ci.yml      # GitHub Actions CI (lint, test, build)
├── server.ts                     # Express backend & Gemini API bridge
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
│   ├── types.ts                  # Shared TypeScript domain interfaces
│   ├── index.css                 # Tailwind v4 @theme tokens & component classes
│   ├── components/               # Top-level UI panels, LandingPage & modals
│   │   └── soap-note/            # Modular SOAP sections, confidence badge & FHIR modal
│   ├── data/                     # Curated drug interaction rules & 6 sample scenarios
│   ├── i18n/                     # EN/ES translation context & locale dictionaries
│   ├── utils/                    # Drug interaction checker & HL7 FHIR R4 converter (offline/langDetector deleted in A1)
│   └── __tests__/                # 6 Vitest suites on A4.3 baseline (41 tests); 7 suites on backend/frontend worktrees
├── evaluation/                   # Python ASR benchmark, A4.3 audit, dataset_v2, NER v1 schema & pytest suites
├── notebooks/                    # Reproducible Colab notebooks (02a, 02b on baseline; 03-06 on work/* branches)
└── [Historical Governance Docs]  # prd.md, architecture.md, design.md, ui-dna.md,
                                  # project-context.md, rules.md, phases.md,
                                  # dependency-lockbase.md, system-instructions.md,
                                  # todo.md, memory.md (append-only)
```

---

## 28. Verified Commands

Executed and verified on 2026-12-03 (`VERIFIED BY TEST`):

| Command | Underlying Script | Result |
|---|---|---|
| `npm run lint` | `tsc --noEmit` | Passed (0 TypeScript errors) |
| `npm test` | `vitest run` | Passed (Baseline `6` files / `41` tests; `work/backend-clinical-platform` `43/43`; `work/frontend-clinical-workflow` `47/47`) |
| `python -m pytest evaluation/tests` | `pytest` (Python 3.14) | Passed (Baseline `17/17`; `work/asr-model-research` `21/21`; `work/clinical-ie-verifier` `21/21` + `20/20` safety suite; `work/dataset-and-research` `20/20`) |
| `npm run build` | `vite build && esbuild server.ts --bundle --platform=node --format=cjs --packages=external --sourcemap --outfile=dist/server.cjs` | Passed (`dist/index.html`, `dist/assets/*`, `dist/server.cjs`) |

Runtime commands (documented in `package.json`, not kept running as daemon during audit):
- `npm run dev` -> `tsx server.ts` (starts Express + Vite middleware on port `3000`)
- `npm start` -> `node dist/server.cjs` (requires `NODE_ENV=production` to serve `dist/` static files; otherwise `server.ts` attempts to create a Vite dev server!)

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
