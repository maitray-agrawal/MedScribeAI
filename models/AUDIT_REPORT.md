# Models 03–08 Audit Report (`models/AUDIT_REPORT.md`)

**Audit Date:** 2026-12-04  
**Scope & Evidence Rule:** Every claim below is grounded strictly in direct local workspace checks and the Drive inspection recorded in `origin/feature/developer-a-a1-online-only:docs/MASTER_EXECUTION_BASELINE.md` (`e710cbd`). Fields not directly inspectable from this local Windows environment (no Google Drive mount, no CUDA GPU, no `torch`/`transformers`/`bitsandbytes`) are explicitly marked `UNKNOWN` / `UNVERIFIED_LOCALLY`. **Zero model weights are committed to Git.**

---

## 1. Local Environment Verification
- **GPU / CUDA:** Not available (`nvidia-smi` unavailable).
- **Python ML Stack:** `torch`, `transformers`, `accelerate`, `bitsandbytes`, and `huggingface_hub` are **missing** locally (`fastapi 0.136.3` present).
- **Google Drive Access:** Not mounted locally (`C:\` filesystem only).
- **Implication:** None of the Drive checkpoints (`03`–`08`) could be loaded or executed for local inference in this session; `loads_and_runs_inference_locally = false` for all 6 models.

---

## 2. Audit of Google Drive Models 03–08

| # | Drive Path | Format & Size | Base Model | Tokenizer / Label Map | Reported Metrics | Local Load & Inference | Classification |
|---|---|---|---|---|---|---|---|
| **03** | `/content/drive/MyDrive/medscribe/models/lid_xlsr_free/` | HF `Wav2Vec2ForSequenceClassification`; size `UNKNOWN` | XLS-R (`wav2vec2-xls-r-300m` family) | Processor `UNKNOWN`; labels `["en","hi","mr","hi_en"]` | `test_acc=0.6463`, `test_macro_f1=0.5821`, **`hi_en` `1/39`** (`33/39` -> `hi`) | `false` (no Drive/torch) | **`unusable`** (for mandatory routing; `DEC-05` optional non-blocking only) |
| **04** | `/content/drive/MyDrive/medscribe/models/clinical_ie_free/best.pt` | PyTorch `.pt` (`1.11 GB`) | `xlm-roberta-base` | XLM-R tokenizer (`UNVERIFIED`); NER+assertion label map `UNKNOWN` | `dev macro-F1=1.0000`, `assertion-acc=1.0000` at epoch 0 on 6,393/809/798 synthetic template rows (overfit suspected) | `false` (no Drive/torch) | **`unverified`** |
| **05** | `/content/drive/MyDrive/medscribe/notebooks/05_soap_qlora.ipynb` | **NONE** (`0 bytes`) | `Qwen2.5-1.5B` QLoRA (intended) | N/A | **FAILED** in Drive (`NameError: name 'model' is not defined`) | `false` (no checkpoint) | **`unusable`** (no checkpoint saved) |
| **06** | `/content/drive/MyDrive/medscribe/notebooks/06_faithfulness_verifier.ipynb` | **NONE** (`0 bytes`) | `UNKNOWN` | 2-way `supported`/`unsupported` skeleton (missing 3-way `NOT_ESTABLISHED`) | **UNEXECUTED** (zero outputs) | `false` (no checkpoint) | **`unusable`** (no checkpoint saved) |
| **07** | `/content/drive/MyDrive/medscribe/models/postproc_mt5_free/final/` | HF directory (`1.20 GB`) | `google/mt5-small` | mT5 tokenizer (`UNVERIFIED`); N/A seq2seq | `eval_loss=1.24e-07` at step 1600 on synthetic templates | `false` (no Drive/torch) | **`unverified`** (disabled by default to preserve verbatim quotes) |
| **08** | `/content/drive/MyDrive/medscribe/models/concept_normalizer_free/final/` | HF directory (`471 MB`) | `BertModel` (`hidden_size=384`) | WordPiece (`UNVERIFIED`); concept index `UNKNOWN` | `recall@1=0.85`; observed failure `"chakkar" -> ("symptom: diarrhea", 0.28)` | `false` (no Drive/torch) | **`unverified`** (candidates-only; never auto-confirm codes) |

### Summary Classification
- **Usable in production today:** **0** of models `03`–`08` are verified ready for autonomous production inference. Deterministic Express gates (`evidenceGate.ts`, `verificationService.ts`) and Gemini/API reference adapters handle current clinical safety-gated drafting, while all adapters fall back safely to `needs_review` on failure.
- **Unusable (`03`, `05`, `06`):**
  - `03` fails Hinglish (`1/39`).
  - `05` and `06` have **no saved checkpoints** in Drive.
- **Unverified (`04`, `07`, `08`):**
  - Checkpoints exist in Drive per `e710cbd`, but training config/label maps/licenses are incomplete locally and none could be load-tested or benchmarked on held-out real data in this environment.

---

## 3. Step 3 Benchmark Status: `Qwen3-4B-Instruct-2507` (4-bit) vs `Qwen2.5-1.5B` QLoRA
- **Status:** **`BLOCKED / NOT RUN`** — **NO WINNER CLAIMED.**
- **Blockers Observed:**
  1. `Qwen2.5-1.5B` QLoRA checkpoint (`05_soap_qlora.ipynb`) **does not exist** in Drive (training failed with `NameError` per `e710cbd`).
  2. Current execution environment has **no CUDA GPU** (`nvidia-smi` unavailable), **no `torch`/`transformers`/`bitsandbytes`**, and **no Google Drive mount**.
- **Reproducible Harness Provided:**
  - `inference/benchmark_qwen.py` + `inference/fixtures/qwen_benchmark_cases.json` compute all 7 required metrics (**JSON validity, completeness, unsupported-claim rate, dose fidelity, negation preservation, latency, peak RAM/VRAM**) on identical `(transcript, accepted_facts)` inputs once run on a CUDA GPU host with valid checkpoints.
