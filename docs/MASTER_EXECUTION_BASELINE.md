# MedScribe Lite — Master Execution Baseline (`docs/MASTER_EXECUTION_BASELINE.md`)

> **Generated:** 2026-12-03 | **Phase:** Part 1 Initial Repository & Drive Reconnaissance  
> **Scope Rule:** Written strictly from direct file inspection, command execution, and live Google Colab / Drive inspection prior to modifying production code.

---

## 1. Verified Git Baseline

- **Repository URL:** `https://github.com/maitray-agrawal/MedScribeAI`
- **Valid Local Clone Root:** `C:\Users\agraw\OneDrive\Desktop\MedScribeAI-main\MedScribeAI` *(Note: sibling directory `MedScribeAI-main` is the extracted archive without `.git` metadata)*
- **Current Branch:** `feature/developer-a-a1-online-only` (tracks `origin/feature/developer-a-a1-online-only`)
- **Verified HEAD Commit:** `6268cb7dbdcecfd58d24441b4fde9bca7dd941cd` (`test(eval): audit ASR metrics and clinical transcription errors`)
- **Working Tree Status:** Clean (`nothing to commit, working tree clean`)
- **Recent History:**
  - `6268cb7` — Ticket A4.3 ASR evaluation audit, script normalization & 64-sample clinical error analysis
  - `4076bfe` — Ticket A4.2 synthetic ASR benchmark results & error analysis
  - `cdef1b3` — Colab `edge-tts` synthesis & numpy audio decoding fix
  - `388a8cc` — Ticket A4.1 synthetic multilingual ASR dataset generator (`dev` 32 + `test_held_out` 64)
  - `1bb0740` — Ticket A4 ASR benchmark notebook & evaluator
  - `940479d` — Ticket A1 removal of offline SOAP generation (`offlineLocalEngine.ts`, `languageDetector.ts`) & Project Brain docs

---

## 2. Actual Current Architecture & Codebase Inventory

- **Frontend Stack:** React `19.0.1`, TypeScript `~5.8.2`, Vite `6.2.3`, Tailwind CSS `^4.1.14`, `lucide-react`, `motion`.
- **Current Frontend Workflow:**
  - `src/App.tsx` (380 lines): toggles `LandingPage` <-> workstation; collects `PatientInfo` (`PatientForm.tsx`) + `TranscriptInput.tsx` (manual text, `en-US`-hardcoded Web Speech API `SpeechRecognition`, 25 MB base64-in-memory audio upload, 6 synthetic scenarios in `src/data/sampleScenarios.ts`).
  - `handleGenerateSOAP()` calls `POST /api/medscribe/generate`; failures show `#error-banner` + `#btn-retry-generate` with **no** offline SOAP fallback (`offlineLocalEngine.ts` and `languageDetector.ts` confirmed absent).
  - Client utilities: `src/utils/drugInteractionChecker.ts` (9 curated rules + allergy/duplicate checks) and `src/utils/fhirConverter.ts` (HL7 FHIR R4 Bundle).
- **Current Backend Routes (`server.ts`, 243 lines):**
  - Hardcoded `PORT = 3000`; `dotenv` is in `package.json` (`^17.2.3`) but **not** imported or invoked in `server.ts`.
  - `GET /api/health` -> `{ status: 'ok', app: 'MedScribe Lite' }`.
  - `POST /api/medscribe/generate` (`50mb` JSON body limit) -> checks `!transcript && !audioBase64`, sends `<patient_demographics>` and `<clinical_transcript>` (+ optional inline `audioBase64`) directly to `@google/genai` model `gemini-3.6-flash` (`temperature: 0.1`, JSON output), and leaks `details: err?.message || String(err)` in HTTP `500`.
- **Actual Persistence Behavior:**
  - Zero server database, zero PostgreSQL/Neon drivers, zero migrations, zero `/api/v1/*` CRUD endpoints.
  - All clinical encounter history (`medscribe_lite_encounters_v1`) is stored unencrypted in browser `localStorage` with hardcoded `status: 'finalized'` (`App.tsx:157`). UI locale (`medscribe_lite_language_v1`) is also in `localStorage`.
- **Authentication & Authorization Status:**
  - Completely **absent** (no login, no session/JWT, no RBAC, no clinic tenancy; `LandingPage.tsx` role selector is an unpersisted demo UI element).
- **Verified Clinical & UI Defects in Current Source:**
  1. `SOAPNoteHeader.tsx:57-59` renders green `Verified` badge (`t.soapView.verifiedBadge`) unconditionally on AI output; `PrintPrescriptionModal.tsx:203` prints `"MedScribe Lite Generated & Physician Approved"`.
  2. `fhirConverter.ts:185` emits `"for undefined."` whenever `rx.duration` is missing (`server.ts` prompt schema, `SOAPNoteView.tsx:216` `addPrescriptionRow`, `PlanSection.tsx`, and `PrintPrescriptionModal.tsx` all omit `duration`), and hardcodes `Composition.status = 'final'`.
  3. `BillingCodingPanel.tsx` is read-only with no `"Verify before billing"` guardrail.
  4. Residual `"Bento"` / `"Gemini 3.6"` branding strings remain in `App.tsx:335`, `SOAPNoteView.tsx:55,58`, `LandingPage.tsx:204,219,220,287`, and `src/i18n/locales/{en,es}.ts`.
  5. `LandingPage.tsx:248,283` says `"5 Scenarios"` while `src/data/sampleScenarios.ts` has `6` scenarios.
  6. `PlanSection.tsx` and 3 modals (`EncounterHistoryModal`, `PrintPrescriptionModal`, `ClinicAnalyticsModal`) use dark `slate-900`/`950` cards inside the light workstation.
  7. Incomplete i18n wiring and no `encounterType` control in `PatientForm.tsx` (`PatientInfo` also has duplicate `sex` and `gender`).
  8. No Zod validation, no rate limiting, no CORS/security headers, and zero Express backend route tests.

---

## 3. Existing Tests & Verification Artifacts

- **Frontend (`Vitest 4.1.10`, `happy-dom`):** 6 test files in `src/__tests__/` (`41` tests reported passing on `6268cb7`): `components.test.tsx`, `documentationConfidence.test.tsx`, `drugInteractions.test.tsx`, `fhirConverter.test.tsx`, `multiLanguagePipeline.test.tsx`, `resilienceAndEdgeCases.test.tsx`. (`offlineLocalEngine.test.tsx` removed in A1.)
- **Python Evaluation (`pytest`):** 3 test files in `evaluation/tests/` (`17` tests reported passing on `6268cb7`): `test_asr_benchmark_eval.py`, `test_synthetic_asr_dataset.py`, `test_audit_asr_eval.py`.
- **A4.3 Fixtures & Reports Present in Repo Checkout (`6268cb7`):**
  - `evaluation/asr_benchmark_eval.py`, `evaluation/synthetic_asr_dataset.py`, `evaluation/audit_asr_eval.py`
  - `evaluation/fixtures/synthetic_manifest_sample.jsonl`, `a4_2_drive_checksums.json`, `a4_2_predictions_snapshot.jsonl`, `a4_3_clinical_error_annotations.json`
  - `evaluation/reports/a4_3_audit_metrics.json`, `a4_3_per_language_metrics.csv`, `a4_3_clinical_errors.jsonl`, `a4_3_clinical_errors.csv`
  - `notebooks/02a_asr_benchmark.ipynb`, `notebooks/02b_synthetic_asr_dataset.ipynb` (committed with `execution_count=None` and `outputs=[]`; Drive outputs documented in `docs/ASR_*.md`)

---

## 4. Discrepancies Between Documentation and Code

1. **`PROJECT_BRAIN.md` is stale vs. post-A1/A4–A4.3 repository:** still claims `offlineLocalEngine.ts` and `languageDetector.ts` exist, describes silent offline fallback in `App.tsx`, cites `7` Vitest files / `46` tests instead of `6` / `41`, and claims `0` notebooks exist in repo.
2. **`CHANGES.md` table rows `CHG-10` and `CHG-28` are stale vs. its own Change History:** `CHG-10` still references deleted `languageDetector.ts`, and `CHG-28` still lists `7` Vitest files / `46/46` tests without mentioning the `17` Python evaluation tests.
3. **`docs/AI_MODEL_REGISTRY.md` predates A4.1–A4.3 and Drive inspection:** marks all Drive notebooks/checkpoints `NOT INSPECTED` and does not reflect the A4.2 benchmark or the newly inspected Drive folders (`medscribe/` and `vaidhya_asr/`).

---

## 5. Google Colab Runtime & Google Drive Artifacts Inspected

### 5.1 Live Colab Environment
- **Hardware:** **CPU-only** (`2` vCPU, `12.67 GB` RAM, `PyTorch 2.14.1+cpu`, **`CUDA available: False`**).
- **Credentials / Secrets:** `HF_TOKEN` missing/unset, `HUGGINGFACE_TOKEN` missing/unset, `GEMINI_API_KEY` missing/unset, `DATABASE_URL` missing/unset (and no local `.env` file).

### 5.2 Drive Datasets Inspected
1. **`/content/drive/MyDrive/MedScribeAI_Evaluation/` (A4.1/A4.2 Frozen Benchmark):**
   - `datasets/dev_manifest.jsonl` (`32` rows), `datasets/held_out_manifest.jsonl` (`64` rows), `96` 16 kHz mono WAVs (`17,234,496` bytes), `results/02a_asr_benchmark/*`.
2. **`/content/drive/MyDrive/medscribe/` (Synthetic Training Pack):**
   - `code/medscribe_datagen.py`, `MedScribeAI_Free_Training_Pack.zip`
   - `data/dialogues.jsonl` (`17.47 MB`), `data/audio_manifest.jsonl` (`1,500` rows: `hi=393`, `mr=367`, `hi_en=363`, `en=377`; `train=1198`, `dev=155`, `test=147`) + `data/audio/*.wav`.

### 5.3 Drive Model Checkpoints & Notebook Logs Inspected
| Artifact / Notebook in Drive | Actual Inspected Status | Evidence Observed |
|---|---|---|
| `vaidhya_asr/ckpt/checkpoint-824`, `checkpoint-1236`, `whisper_merged/`, `whisper_ct2_int8/` | **CHECKPOINT PRESENT (Whisper-small LoRA + CTranslate2 int8)** | `openai/whisper-small` LoRA (`r=32`, `alpha=64`, `q/k/v/out_proj`, 3 epochs, `eval_loss=0.2784`); merged FP32 (`967 MB`) & CTranslate2 int8 (`248 MB`). Holdout ASR test metrics not yet measured in repo. |
| `medscribe/notebooks/02a_asr_zero_shot.ipynb` | **NOTEBOOK AVAILABLE (Partial outputs)** | Ran Whisper zero-shot on `medscribe/data` (`hi` WER `0.253`, `hi_en` WER `0.345`, `mr` WER `1.205`). |
| `medscribe/notebooks/02_asr_whisper_lora.ipynb` (+ `(1)`) | **FAILED IN DRIVE** | Errored on `ModuleNotFoundError: datasets.features._torchcodec` and `NameError: CFG is not defined`; no `medscribe/models/asr_*` checkpoint saved. |
| `medscribe/models/lid_xlsr_free/` (`03_language_id.ipynb`) | **CHECKPOINT PRESENT (UNSUITABLE FOR HINGLISH)** | `Wav2Vec2ForSequenceClassification` (`en/hi/mr/hi_en`); `test_acc=0.6463`, `test_macro_f1=0.5821`, **`hi_en` `1/39` correct** (`33/39` misclassified as `hi`). |
| `medscribe/models/clinical_ie_free/` (`04_clinical_ie_multitask.ipynb`) | **CHECKPOINT PRESENT (`best.pt` 1.11 GB — synthetic overfit suspected)** | `xlm-roberta-base` multi-task NER+assertion on `6,393` train / `809` dev / `798` test synthetic template rows; hit `dev macro-F1 1.0000` at epoch 0 (`assertion-acc 1.0000`). Needs independent load & held-out verification. |
| `medscribe/models/postproc_mt5_free/` (`07_transcript_postprocessor.ipynb`) | **CHECKPOINT PRESENT (`final/` 1.20 GB)** | `mt5-small`, `eval_loss=1.24e-07` at step `1600` on identical synthetic templates. |
| `medscribe/models/concept_normalizer_free/` (`08_concept_normalizer.ipynb`) | **CHECKPOINT PRESENT (`final/` 471 MB)** | `BertModel` (`hidden_size=384`), `recall@1=0.85`; observed failure on `"chakkar" -> ("symptom: diarrhea", 0.28)`. |
| `medscribe/notebooks/05_soap_qlora.ipynb` | **FAILED / NO CHECKPOINT** | CPU fallback errored (`NameError: name 'model' is not defined`). No `Qwen2.5-1.5B` QLoRA checkpoint exists in Drive. |
| `medscribe/notebooks/06_faithfulness_verifier.ipynb` | **UNEXECUTED / NO CHECKPOINT** | 2-way `supported`/`unsupported` skeleton only (missing required 3-way `SUPPORTED`/`CONTRADICTED`/`NOT_ESTABLISHED`); zero outputs or saved model. |

---

## 6. Missing Infrastructure & Blocked vs. Unblocked Tasks

- **Missing Infrastructure / External Credentials:**
  1. Colab GPU / CUDA (`CUDA available: False` in current session) -> blocks GPU-only QLoRA (`Qwen`), full XLM-R/NLI/Whisper multi-epoch GPU training runs, and fast `large-v3-turbo` GPU benchmarking.
  2. `HF_TOKEN` -> blocks gated `ai4bharat/indic-conformer-600m-multilingual` (`401 Client Error`) and gated Indic datasets.
  3. Live `DATABASE_URL` (Neon PostgreSQL) & `GEMINI_API_KEY` -> absent locally (`PG` schema, migrations, repository SQL, and Gemini adapter interface can all be implemented & tested cleanly with deterministic test doubles / contract tests, while live DB/Gemini integration calls remain environment-gated).
- **Unblocked & Executable Now (Across Parallel Workstreams):**
  1. **Workstream A (`work/asr-model-research`):** CPU CTranslate2 int8 benchmark comparing existing `vaidhya_asr/whisper_ct2_int8` vs `Systran/faster-whisper-small` on frozen 64-sample Drive audio (checking first that zero `medscribe/data` overlap exists) using A4.3 metrics; `notebooks/03_whisper_clinical_finetuning.ipynb` & `evaluation/training/whisper_finetuning.py` (CPU-verified smoke/pilot structure + resumable GPU config); typed `ASRAdapter` + uncertainty/hallucination/foreign-script/repetition/dosage detectors.
  2. **Workstream B (`work/backend-clinical-platform`):** `contracts/openapi.yaml`; Zod validation; modular `src/server/` Express architecture; Neon PostgreSQL SQL migrations; Auth/RBAC (`Super Admin`, `Clinic Admin`, `Doctor`, `Receptionist`, `Patient`); immutable SHA-256 note versioning & audit logs; fix `dotenv`/`PORT`/error sanitization; full contract & API integration test suite.
  3. **Workstream C / NLP (`work/clinical-ie-verifier`):** Inspect/load-test `medscribe/models/clinical_ie_free/best.pt` on Colab CPU; implement `ClinicalIEAdapter`, 3-way `FaithfulnessVerifierAdapter`, and `SOAPGeneratorAdapter`; create `notebooks/04_clinical_ie_finetuning.ipynb`, `notebooks/05_clinical_nli_finetuning.ipynb`, `notebooks/05_soap_generation_benchmark.ipynb`; build the 20-case **Clinical Safety Regression Suite** (Part 7).
  4. **Workstream D (`work/dataset-and-research`):** Create `evaluation/annotations/medscribe.clinical_ner.v1.schema.json`, `annotation_guidelines.md`, versioned v2 multilingual clinical corpus pipeline (scalable target `6,000` config/splits disjoint from frozen A4.2), `evaluation/EXPERIMENT_REGISTRY.md`, `docs/RESEARCH_EVIDENCE_REGISTER.md`, and reconcile stale docs (`PROJECT_BRAIN.md`, `AI_MODEL_REGISTRY.md`, `DATA_MODEL.md`, `SECURITY_AND_CLINICAL_SAFETY.md`).
  5. **Workstream E (`work/frontend-clinical-workflow`):** Implement online-only clinical workflow UI (`AI Draft` / `In Review` / `Doctor Approved` gating, raw vs normalized transcript display, uncertain/contradicted/supported evidence spans, editable differentials/tests/`rx.duration`/billing `"Verify before billing"`, auth/encounters API client removing `localStorage` PHI, fix `fhirConverter.ts` `for undefined.` bug, light clinical theme & de-branding) + Vitest tests.
