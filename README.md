# MedScribeAI (`medscribe-lite`)

**An online-only, AI-assisted clinical documentation and workflow research platform** exploring how speech recognition, clinical information extraction, evidence-oriented verification, structured language-model generation, and mandatory clinician review can work together to structure consultation records into reviewable SOAP documentation.

![TypeScript](https://img.shields.io/badge/TypeScript-5.8-blue)
![React](https://img.shields.io/badge/React-19-61dafb)
![Express](https://img.shields.io/badge/Express-4.21-000000)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Neon_Target-336791)
![CI](https://img.shields.io/badge/GitHub_Actions_CI-Passing_on_main-brightgreen)
![License](https://img.shields.io/badge/License-MIT-green)

> **Project Status & Research Prototype Disclaimer:**
> MedScribeAI is an **engineering and research prototype** using synthetic consultation data. It is **not** a certified medical device, has **not** undergone independent clinical validation, and is **not** production-deployed. Automated test suites pass against mocked network calls and in-memory storage; live Neon PostgreSQL execution, cloud hosting (Vercel/Render), live Gemini/GPU inference, and clinician adjudication remain external prerequisites.

---

## Table of Contents

1. [Genuine Application Screenshots](#genuine-application-screenshots)
2. [What Is MedScribeAI?](#what-is-medscribeai)
3. [The Problem We Are Addressing](#the-problem-we-are-addressing)
4. [Our Approach and Actual Workflow](#our-approach-and-actual-workflow)
5. [Core Capabilities and Implementation Status](#core-capabilities-and-implementation-status)
6. [System Architecture Diagram](#system-architecture-diagram)
7. [Technology Stack](#technology-stack)
8. [AI/ML Research and Model Evaluation](#aiml-research-and-model-evaluation)
9. [Actual Benchmark Results and Experimental Parameters](#actual-benchmark-results-and-experimental-parameters)
10. [Clinical Safety and Limitations](#clinical-safety-and-limitations)
11. [Automated Testing and Verified Results](#automated-testing-and-verified-results)
12. [Current Status and Known Limitations](#current-status-and-known-limitations)
13. [Architecture and Repository Structure](#architecture-and-repository-structure)
14. [Local Setup and Environment Configuration](#local-setup-and-environment-configuration)
15. [API and Database Overview](#api-and-database-overview)
16. [Deployment Architecture and Deployment Status](#deployment-architecture-and-deployment-status)
17. [Research Roadmap and Next Milestones](#research-roadmap-and-next-milestones)
18. [Team and Contribution Information](#team-and-contribution-information)
19. [Disclaimer](#disclaimer)

---

## Genuine Application Screenshots

All screenshots below were captured directly from the compiled local build (`node dist/server.cjs`, commit `b8b02e9`) running at `1440 x 900` with synthetic patient data (`Kwame Mensah`) and a synthetic WAV fixture (`synthetic_consult.wav`). **Screenshots demonstrate UI implementation only — not live cloud deployment, live database persistence, or clinical validation.**

| Landing Page (`1440 x 900`) | Clinical Workstation — Patient & Manual Input (`1440 x 900`) |
|---|---|
| ![Landing Page](Screenshots/01-landing-page.png) | ![Clinical Workstation](Screenshots/02-workstation-manual-input.png) |
| *Product introduction, clinic positioning, and workstation entry point ([LandingPage.tsx](src/components/LandingPage.tsx)).* | *Role selector, synthetic patient intake, and manual consultation transcript editor ([App.tsx](src/App.tsx), [PatientForm.tsx](src/components/PatientForm.tsx), [TranscriptInput.tsx](src/components/TranscriptInput.tsx)).* |

| Audio Upload Preview (`1440 x 900`) | Clinician API Sign-In Modal (`1440 x 900`) |
|---|---|
| ![Audio Upload Preview](Screenshots/03-audio-upload-preview.png) | ![Auth Sign-In Modal](Screenshots/04-auth-signin-modal.png) |
| *Uploaded synthetic audio file preview and explicit `Transcribe Audio` trigger ([TranscriptInput.tsx](src/components/TranscriptInput.tsx)).* | *In-memory bearer token authentication dialog (`localStorage` PHI-free) ([AuthModal.tsx](src/components/AuthModal.tsx)).* |

| Server-Backed Encounter History (`1440 x 900`) | Online-Only Error & Retry Preservation (`1440 x 900`) |
|---|---|
| ![Encounter History Modal](Screenshots/05-encounter-history-modal.png) | ![Online Error Retry](Screenshots/06-online-error-retry.png) |
| *Encounter history modal backed by `/api/v1/clinics/:clinicId/encounters` ([EncounterHistoryModal.tsx](src/components/EncounterHistoryModal.tsx)).* | *Honest failure banner when `GEMINI_API_KEY` is unconfigured; transcript & audio inputs remain preserved for retry with zero fabricated offline output.* |

> **Omitted Views Notice:** Live screenshots of populated SOAP output, Evidence & Claims spans, Safety Alerts, Doctor Approval controls, and FHIR R4 Export modals are omitted here because `GEMINI_API_KEY` and a provisioned Neon database were unavailable during local screenshot capture. Those components are implemented and tested via Vitest/RTL (`src/__tests__/`) and loopback HTTP tests (`server/__tests__/a6RuntimeE2E.test.ts`).

---

## What Is MedScribeAI?

MedScribeAI is an AI-assisted clinical documentation research platform exploring how speech recognition, clinical information extraction, evidence-oriented verification, and structured language models can support the transformation of consultation information into reviewable SOAP documentation.

The platform combines manual and audio-based input workflows with a modular application backend, clinical data persistence architecture, model evaluation components, and clinician-controlled documentation workflows.

The project focuses on traceability, structured documentation, uncertainty handling, and human oversight. It is an engineering and research prototype and has not yet established clinical efficacy or production readiness.

It is strictly a documentation assistant, **not** an autonomous clinician, diagnostic system, or prescribing tool.

---

## The Problem We Are Addressing

Clinical consultation information is frequently captured as unstructured conversation or manually entered text notes. Transforming that raw input into structured clinical records requires multiple error-prone steps:

- Transcribing consultation audio (including multilingual and code-switched consultations).
- Reviewing and correcting transcription errors, especially around dosages, units, vitals, and negations.
- Identifying clinically relevant entities (symptoms, medications, allergies, vitals, history).
- Organizing findings into **Subjective, Objective, Assessment, and Plan (SOAP)** sections without fabricating missing facts.
- Surfacing unsupported, ungrounded, or uncertain statements alongside source transcript spans.
- Cross-checking medication, allergy, and clinical safety signals.
- Enforcing explicit clinician review and approval before treating any note as finalized.
- Exporting structured, interoperable records (such as HL7 FHIR R4 bundles) bound strictly to approved note versions.

MedScribeAI investigates how modular AI tooling and deterministic verification gates can structure these workflows while keeping authoritative state, safety checks, and final sign-off under clinician and server control. No claims of measured clinician time savings, diagnostic accuracy improvements, or patient outcome improvements are made.

---

## Our Approach and Actual Workflow

MedScribeAI implements an **online-only** workflow (all legacy offline engines and `localStorage` PHI storage have been permanently removed):

1. **Manual Consultation Path:** Patient intake/context → Manual transcript entry → Encounter persistence (`POST /api/v1/encounters/:id/transcribe` with `manualText`, bypassing ASR) → Clinical IE candidate extraction (`POST /api/v1/encounters/:id/extract`) → SOAP draft generation (`POST /api/v1/encounters/:id/generate-draft` or `/api/v1/soap/draft`) → Evidence verification (`POST /api/v1/encounters/:id/verify`) → Clinician review/edits → Draft versioning → Doctor approval/rejection → Approved FHIR R4 export.
2. **Audio Consultation Path:** Patient intake/context → Audio upload (`<= 10 MB` raw binary / `16 MB` JSON base64 envelope) → ASR transcription (`POST /api/v1/encounters/:id/transcribe` or `/api/v1/audio/transcribe`) with `manualReviewRequired: true` → Clinician transcript review/correction (`Raw vs. Normalized`) → Clinical IE → SOAP draft generation → Evidence verification → Clinician review/edits → Doctor approval/rejection → Approved FHIR R4 export.

---

## Core Capabilities and Implementation Status

| # | Capability | Implemented Surface | Actual Status |
|---|---|---|---|
| 1 | **Manual transcript input** | `TranscriptInput.tsx`, `POST /api/v1/encounters/:id/transcribe` (`manualText`) | **Implemented & Tested (In-Memory / Mocked)** |
| 2 | **Audio upload & transcription integration** | `10 MB` JSON base64 upload, `POST /api/v1/audio/transcribe`, `ASRAdapter` | **Implemented & Tested (`Mocked ASR` / `Colab CPU Eval`)** |
| 3 | **Transcript correction & review** | Raw vs. normalized preview (`TranscriptInput.tsx`), `manualReviewRequired` flag | **Implemented & Tested (UI + Backend Contract)** |
| 4 | **Clinical information extraction** | `ExtractionService`, `compat.ts` (`/ie/extract`, `/encounters/:id/extract`), Python `ClinicalIEAdapter` | **Implemented (`Lexical/Adapter`; Neural IE probe failed OOD)** |
| 5 | **Evidence-oriented claim verification** | `VerificationService`, `EvidenceTab.tsx` (`SUPPORTED` / `NOT_ESTABLISHED` / `CONTRADICTED`), Python 3-way verifier | **Implemented & Tested (`Deterministic Gate`; `20/20` Python safety cases)** |
| 6 | **Structured SOAP note generation** | `GeminiSOAPGeneratorAdapter` (`@google/genai`), `RemoteQwenSOAPAdapter`, `SoapDraftingService` | **Implemented (`Live Gemini/Qwen unverified without API key/GPU`)** |
| 7 | **Editable documentation & billing** | `SOAPNoteView.tsx`, `BillingCodingPanel.tsx` (`"Verify before billing"`), `PATCH`/`POST` versions | **Implemented & Tested (Mocked / In-Memory)** |
| 8 | **Safety alerts & medication checks** | `drugSafety.ts` (server), `drugInteractionChecker.ts` (client 9-rule merge), server patient hydration | **Implemented & Tested (Deterministic Rules)** |
| 9 | **Server-backed encounter management** | `PgClinicalStore` + `MemoryClinicalStore`, `encountersService.ts`, `EncounterHistoryModal.tsx` | **Implemented (`Tested on MemoryClinicalStore`; Live Neon DB unverified)** |
| 10 | **Clinician review & approval workflows** | `ApprovalsService` (`draft` → `in_review` → `approved` \| `rejected`), Doctor-only UI/API gate | **Implemented & Tested (In-Memory / Loopback HTTP)** |
| 11 | **Immutable note versioning & hashes** | SHA-256 `contentSha256`, `migrations/002..004` triggers (`soap_note_versions`, `transcripts`, `note_approvals`) | **Implemented (`SQL static check passed`; Live Postgres triggers unverified)** |
| 12 | **Approved-version FHIR R4 export** | `fhirExportService.ts` (`409 NOT_APPROVED`), fail-closed `FHIRExportModal.tsx` for persisted encounters | **Implemented & Tested (Loopback HTTP / Mocked Fetch)** |
| 13 | **AI research & evaluation pipeline** | `evaluation/` (`asr_benchmark_eval.py`, `audit_asr_eval.py`, `dataset_v2.py`, `safety_regression/`), `notebooks/02a..06` | **Implemented (`33/33 pytest`, `20/20 safety`; GPU/HF runs blocked)** |

---

## System Architecture Diagram

```mermaid
flowchart TD
    UI["React 19 + TypeScript Frontend (src/App.tsx, src/api/client.ts)"]
    Manual["Manual Transcript Input"]
    Audio["Audio Upload (<=10 MB Base64 JSON) + Review"]
    API["Express 4 REST API (server/app.ts, /api/v1/*, compat.ts)"]
    Auth["JWT Auth + Clinic RBAC + Rate Limit (server/middleware/)"]
    ASR["ASRAdapter + TranscriptQualityDetector (manualReviewRequired=true)"]
    IE["ExtractionService (Candidate-Only Concepts)"]
    SOAP["SoapDraftingService (Gemini Adapter / Remote Inference Adapter)"]
    Verify["VerificationService (Quote/Span Gate + Server Patient Hydration + Drug Safety)"]
    Approve["ApprovalsService (Doctor-Only, noteVersionId + SHA-256 contentHash)"]
    FHIR["FhirExportService (409 NOT_APPROVED Guard)"]
    DB[("PostgreSQL (PgClinicalStore / migrations 001..004) [Unverified Live] | MemoryClinicalStore [Tested]")]
    PyInf["Optional Stateless FastAPI Inference (inference/main.py — Zero DB Creds)"]

    Manual --> UI
    Audio --> UI
    UI -->|HTTPS JSON| API
    API --> Auth
    Auth --> API
    API -->|Audio path| ASR
    ASR -->|Raw + Normalized Review| UI
    API -->|Manual bypasses ASR| IE
    ASR --> IE
    IE --> SOAP
    SOAP -->|Optional INFERENCE_BASE_URL| PyInf
    SOAP --> Verify
    Verify --> Approve
    Approve --> FHIR
    API <-->|Authoritative State, Versions & Audit| DB
```

### Architecture Boundaries
- **Implemented:** Full modular Express API (`server/**`), PostgreSQL DDL (`migrations/001..004`), React SPA (`src/**`), Python evaluation & FastAPI inference (`evaluation/**`, `inference/**`).
- **Tested:** Vitest/Supertest backend + loopback HTTP suites running against `MemoryClinicalStore` and stubbed adapters; frontend Vitest/RTL suites running against mocked `fetch`; Python `pytest` & safety regression suites.
- **Intended Deployment:** Vercel (`vercel.json` static frontend + `/api/*` proxy) → Render (`render.yaml` Express API) → Neon PostgreSQL (`DATABASE_URL` / `DATABASE_URL_DIRECT`) + optional dedicated GPU/high-RAM inference host (`INFERENCE_BASE_URL`). **None of these cloud targets are currently live-deployed.**
- **Experimental Research Components:** Colab notebooks (`notebooks/02a..06`), `vaidhya_asr` LoRA checkpoint, `clinical_ie_free` checkpoint, and `dataset_v2.py`.

---

## Technology Stack

| Layer | Technologies Used in Repository |
|---|---|
| **Frontend** | React 19, TypeScript 5.8, Vite 6.2, Tailwind CSS v4, Lucide Icons, Motion |
| **Backend API** | Node.js, Express 4.21, Zod 4, `pg` 8, `cors`, `express-rate-limit`, `dotenv` |
| **Database & Migrations** | PostgreSQL DDL (`migrations/001`–`004`), Neon PostgreSQL target, `tsx server/db/migrate.ts` |
| **AI & Inference** | `@google/genai` (Gemini adapter), FastAPI / Python (`inference/`), `faster-whisper` / `CTranslate2`, `transformers` |
| **Testing & Validation** | Vitest 4.1, React Testing Library, Supertest, Happy-DOM / JSDOM, Pytest 8.4, Hypothesis |
| **Deployment Config** | `vercel.json` (Vercel), `render.yaml` (Render), `.github/workflows/ci.yml` (GitHub Actions) |

---

## AI/ML Research and Model Evaluation

All ML checkpoints and benchmark runs are tracked in [models/registry.json](models/registry.json), [docs/AI_MODEL_REGISTRY.md](docs/AI_MODEL_REGISTRY.md), [evaluation/EXPERIMENT_REGISTRY.md](evaluation/EXPERIMENT_REGISTRY.md), and [evaluation/DATASET_REGISTRY.md](evaluation/DATASET_REGISTRY.md).

### Model Readiness & Safety Decisions

| Model / Component | Stage | Readiness Status (`models/registry.json`) | Default Inference Status | Key Finding / Constraint |
|---|---|---|---|---|
| `deterministic_evidence_gate` | Verification Hard Gate | `INTEGRATED` | **Enabled** | Deterministic transcript quote/span, negation & dosage check; missing evidence = `unknown` |
| `gemini-3.6-flash` | SOAP Draft | `REFERENCE_API` | **Enabled (when `GEMINI_API_KEY` set)** | Cloud API adapter (`server/adapters/geminiSoapAdapter.ts`); Render free-tier compatible |
| `Systran/faster-whisper-small` | ASR | `EVALUATED_SYNTHETIC_CPU` | Adapter-ready (`> 512 MB` RAM) | Baseline CPU eval on 64 synthetic WAVs; unsafe unguarded (`mr` WER `1.1840`, Sinhala hallucination) |
| `vaidhya_asr/whisper_ct2_int8` | ASR (LoRA Fine-tuned) | `VITAL_REGRESSION_DO_NOT_ENABLE_DEFAULT` | **Disabled by default** | Improved dosage (`22/26`) **but regressed vitals (`5/25`)** & corrupted `250mg -> 2500` (`hi_008`) |
| `clinical_ie_free` (`xlm-roberta-base`) | Clinical IE | `OOD_QUALITY_GATE_FAILED_DO_NOT_ENABLE_DEFAULT` | **Disabled by default** | Failed Colab OOD probe (`EXP-IE-PROBE`): synthetic overfitting on `"breakfast"`, `"heart rate"`, past history |
| `ai4bharat/indic-conformer-600m-multilingual` | ASR | `BLOCKED_HF_TOKEN_REQUIRED` | **Blocked** | `401 Client Error: Gated Repo` (`HF_TOKEN` unset; `en` unsupported) |
| `Qwen/Qwen3-4B-Instruct-2507` | SOAP Draft | `PROPOSED_BENCHMARK_CANDIDATE` | **Blocked (`CUDA` required)** | Requires dedicated T4/L4/A10G GPU host (`~8.5 GB` RAM) |
| `lid_xlsr_free` | Language ID | `UNSUITABLE_MANDATORY_ROUTING` | **Disabled (`ENABLE_LANG_ID=false`)** | `DEC-05`: Hinglish recall `1/39`; never a blocking router |
| `postproc_mt5_free` | Postprocessing | `NOT_RECOMMENDED_DEFAULT` | **Disabled (`ENABLE_TRANSCRIPT_POSTPROCESSING=false`)** | Disabled by default to preserve verbatim transcript evidence |

---

## Actual Benchmark Results and Experimental Parameters

> **Evidence Boundary:** All quantitative results below are measured on **synthetic** corpora (`edge-tts` audio or template-generated text) in Google Colab CPU or local Python test runs. **They are engineering/research benchmarks, not clinical validation.**

### Experiment Matrix

| Parameter | `EXP-A4.2` / `EXP-A4.3` (Baseline ASR) | `EXP-A4.4a` (Fine-tuned ASR) | `EXP-IE-PROBE` (Clinical IE Probe) | `EXP-SAFETY-20` (Safety Suite) | `EXP-DS-V2` (Dataset Expansion) | `EXP-A4.4b` & `EXP-SOAP-LLM` |
|---|---|---|---|---|---|---|
| **Model** | `Systran/faster-whisper-small` (`int8`) | `vaidhya_asr/whisper_ct2_int8` (LoRA merged `ct2 int8`) | `clinical_ie_free/best.pt` (`xlm-roberta-base`, `1.11 GB`) | Deterministic IE + Verifier + SOAP Adapter | N/A (Dataset & NER Schema Builder) | `indic-conformer-600m`, `large-v3-turbo`, `Qwen2.5-1.5B` / `Qwen3-4B` |
| **Model Source** | HF `536b0662742c...` (MIT) | Google Drive (`248 MB` LoRA on `openai/whisper-small`) | Google Drive (`medscribe/models/clinical_ie_free/`) | Repo (`evaluation/nlp/`, `evaluation/safety_regression/`) | Repo (`evaluation/dataset_v2.py`) | Hugging Face / Colab notebooks `03`–`06` |
| **Task** | Multilingual ASR | Multilingual ASR | Clinical NER & Assertion | Adversarial Safety & Faithfulness Verification | Multilingual NER Dataset (`medscribe.clinical_ner.v1`) | ASR Scaling & SOAP LLM Benchmarking |
| **Dataset** | `medscribe.eval.a4_2` (`test_held_out`, `edge-tts==7.4.2`) | `medscribe.eval.a4_2` (`test_held_out`, identical 64 WAVs) | 9 multilingual OOD text probes (post-Colab load) | `medscribe.safety_regression.v1` | `medscribe.multilingual.v2` | `test_held_out` / `dataset_v2` |
| **Dataset Size** | 64 WAVs (16 per language; `370.80s` audio) | 64 WAVs (16 per language) | 9 OOD text probes | 20 adversarial cases | 6,000 samples (`4,800` train / `600` dev / `600` test) | Not executed |
| **Language** | `en`, `hi`, `mr`, `hi-en` | `en`, `hi`, `mr`, `hi-en` | Multilingual (`en`, `hi`, `hi-en`) | `en`, `hi`, `mr`, `hi-en` | `en`, `hi`, `mr` (`dev`+`mixed`), `hi-en` | `en`, `hi`, `mr`, `hi-en` |
| **Hardware** | Colab CPU (`2` vCPU, `12.67 GB` RAM, `CUDA: False`), Peak RSS `2,736.27 MB` | Colab CPU (`2` vCPU, `12.67 GB` RAM, `CUDA: False`), Peak RSS `4,110.09–4,114.70 MB` | Colab CPU (load `26.90s`, Peak RSS `5,604.1 MB`, probe `1.53s`) | Local Python | Local Python | Colab CPU (`CUDA: False`) |
| **Quantization** | `int8` (`faster-whisper`) | `int8` (`ctranslate2`) | FP32 (`xlm-roberta-base`) | N/A | N/A | N/A |
| **Training** | Pretrained zero-shot (none) | LoRA `r=32`, `alpha=64` (epochs/LR/batch: `Not reported` in repo) | Pre-existing Drive checkpoint (`Not reported` in repo) | Deterministic rules / adapters | Synthetic template generator (`0` frozen A4 overlap) | `Not executed` (GPU required) |
| **Evaluation** | Strict WER **`0.6651`**, CER **`0.4366`**; Norm WER `0.5551`, Script WER `0.4555`; RTF `3.7507` (`en` `0.1338`, `hi` `0.5829`, `mr` `1.1840`, `hi-en` `0.8523` strict) | Strict WER `0.5434`, CER `0.4159`; Norm WER `0.4314`, Script WER `0.3183`; RTF `2.2391` (`12.97s` mean, `19.95s` p95) | Qualitative OOD failure: labeled `"breakfast"`/`"dinner"` as `SYMPTOM`, `"heart rate"`/`"SpO2"` as absent `SYMPTOM`, past history as `present` | **20 / 20 passed** (`all_passed: true`) | `0` cross-split leaks, `0` A4 leaks, `0` NFC offset errors (`3/3` `test_dataset_v2.py` tests passed) | `Not evaluated` |
| **Safety Evaluation** | Med-Entity Err `0.6263` (`62/99`); Dosage+Unit `15/26` (`57.7%`); Vital `10/25` (`40.0%`); Neg `18/25` (`72.0%`); `mr_006` `1000mg->100 mg`, `mr_015` Sinhala hallucination | Dosage+Unit **`22/26` (`84.6%`)**; **Vital regressed `5/25` (`20.0%`)** (`36.8 C->368 c`); `hi_008` **`250mg -> 2500`** overdose; Neg `19/25` (`76.0%`) | Failed OOD quality & temporality gate | Verified 10x dose, `SpO2` swap, `bpm` vs `BP`, Hindi/Marathi/Hinglish negation, `NOT_ESTABLISHED` on missing frequency/duration | Structurally forbids `clinician_validated` without `>=2` annotators + senior adjudication | `Not evaluated` |
| **Status** | **Evaluated (Baseline)** | **Evaluated — Do Not Enable by Default** | **Evaluated — Rejected (OOD Failed)** | **Verified (`20/20`)** | **Verified (`Pytest`)** | **Blocked (`CUDA` / `HF_TOKEN` / `GEMINI_API_KEY`)** |

---

## Clinical Safety and Limitations

MedScribeAI is governed by strict clinical documentation safety principles:

- **AI-generated documentation is always a draft:** Outputs carry `workflow_status: 'draft'` until explicitly reviewed and acted upon by a clinician.
- **Mandatory clinician review and approval:** Only users with the `doctor` role can execute final approval or rejection (`ApprovalsService` + `SOAPNoteHeader.tsx`).
- **No fabricated clinical facts:** The system must never invent symptoms, diagnoses, vitals, medications, dosages, allergies, laboratory values, or treatment plans.
- **Missing information remains missing or uncertain:** Unestablished claims remain `NOT_ESTABLISHED` (`unknown`), never automatically converted into `CONTRADICTED` or fabricated defaults.
- **Source transcript grounding:** `VerificationService` aligns SOAP claims against exact transcript quotes/offsets and flags dosage or negation mismatches (`CONTRADICTED`).
- **No autonomous diagnosis or prescribing:** Billing suggestions carry `"Verify before billing"` and safety alerts are decision-support signals only.
- **Approved-only server FHIR export:** Encounter-backed FHIR R4 export requires an `approved` version (`409 NOT_APPROVED` otherwise) and fails closed on server error in `FHIRExportModal.tsx`.
- **Synthetic data only:** All repository scenarios, evaluation manifests, and screenshots use synthetic data only.

---

## Automated Testing and Verified Results

### Executed Local Verification (Post-Final Code Commit `b8b02e9`)

| Check / Command | Exit Code | Measured Result | Scope & Limitations |
|---|---:|---|---|
| `npm run lint` (`tsc --noEmit`) | `0` | Passed (`0` TypeScript errors) | Static typecheck across `src/` & `server/` |
| `npm run db:check` (`tsx server/db/migrate.ts --check`) | `0` | Passed (`4` SQL files: `001`–`004` validated) | Static SQL table/trigger check only — **not equivalent to executing migrations on Neon PostgreSQL** |
| `npm test` (`vitest run`) | `0` | **21 test files, 104 tests passed, 0 failed, 0 skipped** (`13.49s`) | Frontend suites use mocked `fetch`; backend & loopback HTTP E2E suites use `MemoryClinicalStore` and deterministic stubs |
| `npm run build` | `0` | Passed (`dist/index.html` `0.45 kB`, `dist/server.cjs` `222.3kb`) | Compiled production frontend & Express bundle |
| `python -B -m pytest evaluation/tests inference/tests -v -p no:cacheprovider` | `0` | **33 passed, 0 failed, 0 skipped** (`24.53s`) | Python evaluation, `dataset_v2`, and stateless inference unit tests |
| `python -B evaluation/safety_regression/regression_suite.py` | `0` | **20 / 20 passed** (`all_passed: true`) | Deterministic adversarial safety fixtures — **not clinical validation** |
| `git diff --cached --check` | `0` | Passed (`0` whitespace/conflict issues) | Clean working tree check |
| Local compiled server smoke test (`node dist/server.cjs`, `PORT=3458`, `NODE_ENV=production`) | `0` | `/api/health` -> `200`, `/api/v1/ready` -> `200` (`database: memory`, `inference: unreachable`) | Local process check only — **not a live cloud deployment or Postgres connection** |

### GitHub Actions CI Verification

- Verified via GitHub API (`https://api.github.com/repos/maitray-agrawal/MedScribeAI/actions/runs`):
  - **Commit:** `b8b02e900d392fed8560607bbc44f5d2130c01ab`
  - **Workflow:** `CI` ([.github/workflows/ci.yml](.github/workflows/ci.yml)) — Run ID `47193936983`
  - **Status:** `completed` / **`success`**
  - **CI Scope:** Runs `npm ci`, `npm run lint`, `npm run db:check`, `npm run test`, and `npm run build` on `ubuntu-latest` (Node 20). CI does **not** run Python `pytest`, live PostgreSQL migrations, or cloud deployments.

---

## Current Status and Known Limitations

1. **Live Neon PostgreSQL Execution Unverified (`HIGH`):** `DATABASE_URL` and `DATABASE_URL_DIRECT` are unconfigured locally (`npm run db:migrate` exits `1`). `PgClinicalStore` queries and `migrations/001..004` triggers have **not** been executed against a real PostgreSQL instance.
2. **Silent In-Memory Store Fallback When `DATABASE_URL` Is Absent (`HIGH`):** In `server/db/pool.ts`, `createStore(config)` silently instantiates `MemoryClinicalStore` whenever `config.databaseUrl` is unset — even when `NODE_ENV=production`. Production startup should fail closed if `DATABASE_URL` is missing.
3. **Standalone Unpersisted Approval & Client-Side FHIR Preview (`MEDIUM`):** In `src/App.tsx` and `src/components/soap-note/FHIRExportModal.tsx`, encounter-backed records (`activeEncounterId` set) strictly enforce server-side approval and fail closed on server FHIR errors; however, an unpersisted standalone session (`activeEncounterId === undefined`, e.g., before saving an encounter to the server) still allows local React `workflowStatus = 'approved'` and client-side `exportToFHIRBundle(...)` preview.
4. **Live Cloud Deployments Unverified (`HIGH`):** `vercel.json` and `render.yaml` exist, but neither Vercel nor Render has been deployed or verified with live public URLs.
5. **Live Provider & Inference Runtime Unverified (`HIGH`):** `GEMINI_API_KEY`, `INFERENCE_BASE_URL`, `HF_TOKEN`, and CUDA GPUs are unavailable in this environment; live LLM/ASR inference latency and error behavior remain unverified.
6. **Clinical Validation Pending (`HIGH`):** Zero real patient consultations or dual-clinician adjudications have been conducted.
7. **Token Revocation & Session Security Review (`MEDIUM`):** `PgClinicalStore` now includes `revoked_tokens` persistence in `migrations/004`, but multi-instance PostgreSQL revocation, refresh/expiry flows, and full security penetration testing await live DB deployment.
8. **Production Same-Origin Asset CORS Requirement (`LOW`):** When serving the Vite build directly from `server.ts` (`SERVE_FRONTEND=true`, `NODE_ENV=production`), `FRONTEND_ORIGIN` must include the serving origin because Vite's `<script type="module" crossorigin>` sends an `Origin` header (`corsAllowlist` returns `403` if `FRONTEND_ORIGIN` is empty in production).
9. **Minor UI Label & Doc Drift (`LOW`):** `src/i18n/locales/en.ts` still displays `"Upload Audio (<= 25 MB)"` on the upload button label even though `TranscriptInput.tsx`, `client.ts`, and the backend enforce a **10 MB** raw audio limit; some legacy root markdown files (`prd.md`, `todo.md`) retain historical notes superseded by [PROJECT_BRAIN.md](PROJECT_BRAIN.md) and [CHANGES.md](CHANGES.md).

---

## Architecture and Repository Structure

```text
MedScribeAI/
├── server.ts                  # Express entrypoint (mounts server/app.ts + graceful shutdown)
├── server/                    # Modular backend (app, config, db, middleware, adapters, services, routes/v1)
├── migrations/                # PostgreSQL DDL migrations 001..004 (schema, triggers, rejected status, revoked_tokens)
├── contracts/openapi.yaml     # OpenAPI 3.1.0 API specification
├── src/                       # React 19 + TypeScript + Vite frontend
│   ├── App.tsx                # Root clinical workstation & workflow state
│   ├── api/client.ts          # Online REST client (in-memory token, 10 MB audio guard, timeout, fail-closed FHIR)
│   ├── components/            # Header, AuthModal, PatientForm, TranscriptInput, SOAPNoteView, EvidenceTab, Modals
│   ├── data/                  # Curated drug rules & 6 synthetic sample scenarios
│   ├── utils/                 # Deterministic drug interaction checker & FHIR R4 converter
│   └── __tests__/             # Frontend Vitest + RTL test suites
├── inference/                 # Stateless Python FastAPI inference service + unit tests
├── evaluation/                # ASR benchmark, A4.3 audit, dataset_v2, 20-case safety regression & pytest suites
├── models/registry.json       # Model readiness inventory & safety exclusion flags
├── notebooks/                 # Reproducible Colab notebooks (02a–06)
├── docs/                      # Supporting architecture, PRD, API, data model, safety & experiment docs
├── Screenshots/               # Genuine 1440x900 local build UI screenshots
├── vercel.json                # Vercel frontend deployment & /api/* proxy config
├── render.yaml                # Render backend deployment Blueprint
└── .env.example               # Documented environment variable template
```

---

## Local Setup and Environment Configuration

### Prerequisites
- **Node.js** `v18+` (CI uses Node `20`) and **npm**
- **Python** `3.11+` with `pytest` (for `evaluation/` and `inference/` tests)
- Optional for live AI/DB: `GEMINI_API_KEY` and a PostgreSQL / Neon `DATABASE_URL`

### Installation & Local Commands (`package.json`)

```bash
git clone https://github.com/maitray-agrawal/MedScribeAI.git
cd MedScribeAI
npm ci
```

Copy [.env.example](.env.example) to `.env` and set values locally (never commit `.env` or real secrets):

| Variable | Purpose |
|---|---|
| `PORT` | Express listen port (default `3000`) |
| `NODE_ENV` | `development` or `production` |
| `SERVE_FRONTEND` | `true` to serve `dist/` from Express (`false` when hosted on Vercel) |
| `FRONTEND_ORIGIN` | Comma-separated allowed CORS origins (required in `production`) |
| `DATABASE_URL` / `DATABASE_URL_DIRECT` | Pooled runtime PostgreSQL URL and direct migration URL |
| `AUTH_SECRET` | Signing secret for session bearer tokens (required in `production`) |
| `GEMINI_API_KEY` | Server-side Google Gemini API key |
| `INFERENCE_BASE_URL` / `INFERENCE_API_KEY` | Optional external Python FastAPI inference endpoint & key |
| `AUDIO_JSON_LIMIT` / `MAX_AUDIO_BYTES` | Aligned audio upload limits (`16mb` JSON envelope / `10485760` bytes raw audio) |

```bash
# Start development server (Express + Vite middleware on PORT, default 3000)
npm run dev

# Typecheck, static SQL migration check, and unit/integration tests
npm run lint
npm run db:check
npm test

# Run PostgreSQL migrations (requires DATABASE_URL_DIRECT or DATABASE_URL)
npm run db:migrate

# Build frontend (dist/) + backend (dist/server.cjs) and start in production mode
npm run build
NODE_ENV=production npm start

# Python evaluation, dataset, inference & safety suites
python -B -m pytest evaluation/tests inference/tests -v -p no:cacheprovider
python -B evaluation/safety_regression/regression_suite.py
```

---

## API and Database Overview

- **Contract:** [contracts/openapi.yaml](contracts/openapi.yaml)
- **Migrations:** [migrations/001_initial_schema.sql](migrations/001_initial_schema.sql) through [migrations/004_a6_postgres_runtime_fixes.sql](migrations/004_a6_postgres_runtime_fixes.sql) define organizations, clinics, users, clinic memberships, patients, encounters, consents, audio assets, transcripts/transcript versions, clinical facts, evidence spans, SOAP note versions, note approvals, safety alerts, billing suggestions, model runs, audit logs/events, model registry, and `revoked_tokens`, with PL/pgSQL immutability triggers on approved notes, transcripts, approvals, and audit logs.
- **Primary `/api/v1/*` Routes:**
  - Auth: `POST /api/v1/auth/login`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/me`
  - Patients & Encounters: `/api/v1/clinics/:clinicId/patients`, `/api/v1/patients/:patientId`, `/api/v1/clinics/:clinicId/encounters`, `/api/v1/encounters/:encounterId`
  - Pipeline & Compat: `/api/v1/audio/transcribe`, `/api/v1/encounters/:encounterId/transcribe`, `/api/v1/ie/extract`, `/api/v1/encounters/:encounterId/extract`, `/api/v1/verify`, `/api/v1/encounters/:encounterId/verify`, `/api/v1/soap/draft`, `/api/v1/encounters/:encounterId/generate-draft`, `/api/v1/encounters/:encounterId/draft`
  - Governance, Export & Audit: `POST /api/v1/encounters/:encounterId/versions`, `POST /api/v1/encounters/:encounterId/versions/:versionId/submit-review`, `POST /api/v1/encounters/:encounterId/approve`, `POST /api/v1/encounters/:encounterId/reject`, `GET /api/v1/encounters/:encounterId/versions/:versionId/fhir`, `GET /api/v1/encounters/:encounterId/versions/latest/fhir`, `GET /api/v1/clinics/:clinicId/audit-logs` (`super_admin` and `clinic_admin` only)

---

## Deployment Architecture and Deployment Status

- **Intended Topology:**
  - **Frontend:** Vercel ([vercel.json](vercel.json)) serving Vite static output (`dist/`) and proxying `/api/*` to Render.
  - **Backend API:** Render ([render.yaml](render.yaml)) running `node dist/server.cjs` (`healthCheckPath: /api/health`).
  - **Database:** Neon PostgreSQL (`DATABASE_URL` pooled runtime + `DATABASE_URL_DIRECT` migrations).
  - **AI Inference:** Cloud Gemini API and/or separate GPU/high-RAM host (`INFERENCE_BASE_URL`) — Render's `512 MB` free tier cannot host local transformers (`render_free_tier_can_host_transformers: false`).
- **Actual Deployment Status:** **Not Deployed.** Configuration files exist (`vercel.json`, `render.yaml`), and `dist/server.cjs` passes local health/readiness smoke checks, but cloud provisioning, secrets injection, and live public endpoint verification have not been executed.

---

## Research Roadmap and Next Milestones

Tracked in [docs/ROADMAP.md](docs/ROADMAP.md) and [PROJECT_BRAIN.md](PROJECT_BRAIN.md):
1. Provision disposable Neon PostgreSQL (`DATABASE_URL` / `DATABASE_URL_DIRECT`), execute `npm run db:migrate`, and run live PostgreSQL integration & immutability tests (fail closed on missing `DATABASE_URL` in production).
2. Deploy staging API (Render) and frontend (Vercel) with `GEMINI_API_KEY` and verify live end-to-end persistence and fail-closed approval/FHIR behavior.
3. Unblock `CUDA` + `HF_TOKEN` evaluations (`ai4bharat/indic-conformer-600m-multilingual`, `faster-whisper-large-v3-turbo`, `Qwen3-4B-Instruct-2507`), resolve `vaidhya_asr` vital-sign decimal regression, and retrain `clinical_ie_free` on `medscribe.multilingual.v2`.
4. Conduct blinded dual-clinician review on sampled consultations before any controlled clinical pilot.

---

## Team and Contribution Information

- **Repository:** `https://github.com/maitray-agrawal/MedScribeAI` (canonical branch: `main`)
- **Governance & Logs:** [PROJECT_BRAIN.md](PROJECT_BRAIN.md) (canonical architecture/truth), [CHANGES.md](CHANGES.md) (change register), [memory.md](memory.md) (chronological engineering log), and [docs/DEVELOPMENT_WORKFLOW.md](docs/DEVELOPMENT_WORKFLOW.md).
- **License:** MIT — see [LICENSE](LICENSE).

---

## Disclaimer

MedScribeAI is an academic and engineering research prototype. It is **not** cleared or approved by any regulatory body (FDA, CDSCO, CE, etc.) for clinical diagnosis, treatment, prescribing, or autonomous medical decision-making, and **does not** claim HIPAA, GDPR, or Indian DPDP/ABDM/DISHA compliance. Use synthetic data only; qualified clinicians remain solely responsible for all medical decisions and finalized clinical records.
