# Phased Development Roadmap (`docs/ROADMAP.md`)

> **Canonical Reference:** [PROJECT_BRAIN.md](../PROJECT_BRAIN.md) | **Change Register:** [CHANGES.md](../CHANGES.md)
> **Note:** Phases 1–10 below are **`PROPOSED`**. Do not begin implementation phases until Developer A and Developer B review and agree on `PROJECT_BRAIN.md` and resolve blocking open decisions.

---

## Phase Overview

| Phase | Title | Status | Primary Owner |
|---|---|---|---|
| **Phase 0** | Repository Intelligence & Documentation | `IN PROGRESS` | Developer A |
| **Phase 1** | Baseline Stabilization & Regression Testing | `PROPOSED` | Shared (Dev A + Dev B) |
| **Phase 2** | Online Application Backend & Neon Persistence | `PROPOSED` | Developer B (UI sync: Dev A) |
| **Phase 3** | Authentication & Configurable RBAC | `PROPOSED` | Shared (Dev B BE / Dev A UI) |
| **Phase 4** | Pretrained ASR Evaluation & Adapter Integration | `PROPOSED` | Developer B (Capture UI: Dev A) |
| **Phase 5** | Clinical NLP & SOAP Model Benchmarking & Integration | `PROPOSED` | Developer B |
| **Phase 6** | Claim-Level Evidence Verification & Clinical Safety | `PROPOSED` | Shared (Dev B Verifier / Dev A UI) |
| **Phase 7** | Doctor Approval & Immutable Note Versioning | `PROPOSED` | Shared (Dev B Versioning / Dev A Gate UI) |
| **Phase 8** | UI Integration, Evidence Visualization & Usability | `PROPOSED` | Developer A |
| **Phase 9** | Approved-Version FHIR Export, Editable Billing & Audit | `PROPOSED` | Shared |
| **Phase 10** | Deployment & External Demonstration | `PROPOSED` | Shared (Dev A Vercel / Dev B Render) |

---

## Detailed Phase Specifications

### Phase 0 — Repository Intelligence & Documentation
- **Objective:** Reconcile existing docs with actual code, establish `PROJECT_BRAIN.md`, `CHANGES.md`, and `docs/*`, and hand off to Developer B.
- **Dependencies:** Checked-out repository.
- **Expected Deliverables:** `PROJECT_BRAIN.md`, `CHANGES.md`, 11 `docs/*` files, reconciled root docs, `memory.md` summary.
- **Owner:** Developer A.
- **Acceptance Criteria:** Every path, test count, and code contract verified; `npm run lint`, `npm test`, `npm run build` pass; GitHub handoff complete.
- **Risks:** Colab notebooks & Drive checkpoints are external (`NOT INSPECTED` here).
- **Status:** `IN PROGRESS`.

### Phase 1 — Baseline Stabilization & Regression Testing
- **Objective:** Fix immediate safety/code bugs without breaking existing functionality, and add backend route tests before refactoring.
- **Dependencies:** Phase 0 approval by Dev A & Dev B.
- **Expected Deliverables:**
  - Replace premature `"Verified"` / `"Physician Approved"` labels with `"AI Draft — Requires Doctor Review"`.
  - Fix `rx.duration` `undefined` bug in `src/utils/fhirConverter.ts`.
  - Wire `dotenv` and `process.env.PORT` in `server.ts`; sanitize `details: err?.message` in HTTP 500; remove `'User-Agent': 'aistudio-build'` and residual `Gemini 3.6`/`Bento` strings.
  - Add Supertest/Vitest tests for `server.ts` (`/api/health`, `/api/medscribe/generate`).
  - Complete `useTranslation()` wiring across components or lock EN/ES scope.
- **Owner:** Shared (Dev B: `server.ts` + backend tests; Dev A: UI copy/labels + `fhirConverter.ts`).
- **Acceptance Criteria:** `npm run lint`, `npm test` (including new backend tests), and `npm run build` pass.
- **Risks:** Existing component tests assert some current strings (e.g., `"Gemini 3.6"`, `"Verified"` if checked) — update tests intentionally alongside UI fixes.
- **Status:** `PROPOSED`.

### Phase 2 — Online Application Backend & Persistence
- **Objective:** Transition from `localStorage` + `offlineLocalEngine.ts` (`LEGACY`) to modular Express API (`/api/v1`) + Neon PostgreSQL.
- **Dependencies:** Phase 1, ADR-01 (Neon schema/ORM choice), ADR-03 (audio storage choice).
- **Expected Deliverables:** Modular `server` directory, Neon SQL migrations, Patient & Encounter CRUD APIs, removal of `offlineLocalEngine.ts` fallback and `localStorage` encounter PHI, updated online-only error/retry UI.
- **Owner:** Developer B (Backend/DB); Developer A (UI wiring & error states).
- **Acceptance Criteria:** Encounters persist across browsers/reloads in Neon PostgreSQL; zero PHI written to `localStorage`.
- **Risks:** Breaking existing `resilienceAndEdgeCases.test.tsx` tests that explicitly test offline fallback — must replace with online-only retry/error tests.
- **Status:** `PROPOSED`.

### Phase 3 — Authentication & Role-Based Permissions
- **Objective:** Secure all endpoints and views with authentication, clinic tenancy, and 5-role RBAC (`Super Admin`, `Clinic Admin`, `Doctor`, `Receptionist`, `Patient`).
- **Dependencies:** Phase 2, ADR-04 (Auth provider), ADR-06 (RBAC PHI visibility rules).
- **Expected Deliverables:** Auth middleware, RBAC policy guards, clinic admin user management endpoints, login & role-gated frontend routes.
- **Owner:** Shared (Dev B API/RBAC; Dev A Login & role dashboards).
- **Acceptance Criteria:** Unauthorized or cross-clinic/cross-role requests return `401`/`403` with automated tests.
- **Risks:** Unclear PHI boundaries for `Clinic Admin` / `Super Admin` if ADR-06 is unresolved.
- **Status:** `PROPOSED`.

### Phase 4 — Pretrained ASR Evaluation & Integration
- **Objective:** Benchmark open-weight ASR candidates and integrate `ASRAdapter` with object-storage audio upload.
- **Dependencies:** Phase 2, Drive inspection of `02a_asr_zero_shot.ipynb` & `02_asr_whisper_lora.ipynb`.
- **Expected Deliverables:** Reproducible benchmark report (`faster-whisper small` vs `large-v3-turbo` vs AI4Bharat `IndicConformer` on EN/HI/MR/Hinglish), presigned audio upload, `ASRAdapter` integration, manual transcript bypass verified.
- **Owner:** Developer B (Benchmark & Adapter); Developer A (Audio recorder/uploader UI).
- **Acceptance Criteria:** Benchmark metrics (WER, CER, medical term errors, negation errors, latency) logged in `docs/AI_MODEL_REGISTRY.md`; audio transcribes end-to-end into `transcripts` table.
- **Risks:** Code-switched Hinglish ASR accuracy or inference latency on CPU/budget GPUs.
- **Status:** `PROPOSED`.

### Phase 5 — Clinical NLP & SOAP Model Integration
- **Objective:** Inspect Drive checkpoints (`04`–`08`), benchmark `Qwen2.5-1.5B` QLoRA vs `Qwen3-4B-Instruct-2507`, and deploy modular adapters.
- **Dependencies:** Phase 4, Drive checkpoint load tests, ADR-02 (Inference hosting).
- **Expected Deliverables:** `SOAPGeneratorAdapter`, `ClinicalIEAdapter`, optional `ConceptNormalizerAdapter`, benchmark table on identical clinical cases, `model_runs` telemetry logging.
- **Owner:** Developer B.
- **Acceptance Criteria:** Selected SOAP model passes JSON validity, dosage fidelity, negation preservation, and zero-fabrication checks; XLS-R LangID kept non-mandatory unless real-audio eval passes.
- **Risks:** Checkpoint incompatibility, missing tokenizers/label maps in Drive, or VRAM constraints.
- **Status:** `PROPOSED`.

### Phase 6 — Evidence Verification & Clinical Safety
- **Objective:** Implement claim-level faithfulness verification, uncertainty semantics, and server-side deterministic drug/allergy safety engine.
- **Dependencies:** Phase 5.
- **Expected Deliverables:** `FaithfulnessVerifierAdapter` storing `clinical_evidence_spans`, server-side expanded drug interaction/allergy checker, missing-evidence vs contradiction rules.
- **Owner:** Shared (Dev B Verifier/Safety API; Dev A Evidence/Alert UI).
- **Acceptance Criteria:** Every generated claim maps to transcript span/quote or is flagged `unsupported`/`uncertain`; zero fabricated clinical facts pass silently.
- **Risks:** Verifier latency overhead and span-alignment accuracy across translated/multilingual transcripts.
- **Status:** `PROPOSED`.

### Phase 7 — Doctor Approval & Immutable Note Versioning
- **Objective:** Enforce mandatory Doctor review and explicit sign-off creating immutable, hash-verified note versions.
- **Dependencies:** Phase 2, Phase 3, Phase 6.
- **Expected Deliverables:** Append-only `soap_note_versions` with SHA-256 hash, `POST /api/v1/encounters/:id/approve`, post-approval new-draft spawning, Doctor review/sign-off UI.
- **Owner:** Shared (Dev B Versioning/Hashing; Dev A Review/Approval UI).
- **Acceptance Criteria:** Approved versions cannot be mutated at DB or API level; edits after approval create `vN+1-draft`.
- **Risks:** UX friction if review/approval flow has too many clicks.
- **Status:** `PROPOSED`.

### Phase 8 — UI Integration & Usability Improvements
- **Objective:** Polish clinical workstation UX, evidence highlighting, unified light clinical surfaces, print stylesheet, and full i18n.
- **Dependencies:** Phases 6 & 7.
- **Expected Deliverables:** Side-by-side transcript evidence viewer, unified light surface tokens (`PlanSection` & modals), `@media print` Rx layout, responsive desktop/tablet/mobile QA, accessibility audit.
- **Owner:** Developer A.
- **Acceptance Criteria:** Clear visual separation between `AI Draft` and `Doctor Approved`, WCAG contrast checks pass, all UI strings localized cleanly.
- **Risks:** Dense clinical UI clutter on smaller screens.
- **Status:** `PROPOSED`.

### Phase 9 — FHIR / Export & Audit
- **Objective:** Restrict FHIR R4 and Rx exports to exact approved versions, make ICD-10/CPT editable with `"Verify before billing"`, and expose Admin audit logs.
- **Dependencies:** Phase 7.
- **Expected Deliverables:** Server-side approved-only FHIR R4 generator, editable `BillingCodingPanel` with `"Verify before billing"`, `audit_logs` capture across all clinical actions + Admin viewer.
- **Owner:** Shared (Dev B Export/Audit API; Dev A Billing & Audit UI).
- **Acceptance Criteria:** Unapproved drafts cannot export `Composition.status = 'final'`; every export and approval writes an immutable audit log.
- **Risks:** FHIR R4 validation edge cases against target EHR profiles.
- **Status:** `PROPOSED`.

### Phase 10 — Deployment & External Demonstration
- **Objective:** Deploy online-only stack to Vercel + Render + Neon + Inference host and complete pre-demo security/compliance checklist.
- **Dependencies:** Phases 1–9.
- **Expected Deliverables:** Live staging & production URLs, CI/CD checks, DB backups, synthetic-data external demo script, formal compliance gap sign-off before any real clinic pilot.
- **Owner:** Shared (Dev A Vercel; Dev B Render/Neon/Inference).
- **Acceptance Criteria:** All CI checks green, end-to-end smoke tests pass against live staging, zero secrets/PHI exposed.
- **Risks:** Inference cold starts or GPU hosting cost overruns.
- **Status:** `PROPOSED`.
