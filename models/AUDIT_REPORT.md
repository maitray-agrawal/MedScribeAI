# Models 03–08 Audit Report (`models/AUDIT_REPORT.md`)

**Audit Date:** 2026-12-04  
**References:** `docs/AI_MODEL_REGISTRY.md`, `docs/DECISIONS_AND_OPEN_QUESTIONS.md` (`ADR-05`, `DEC-02`, `DEC-05`), and `origin/feature/developer-a-a1-online-only:docs/MASTER_EXECUTION_BASELINE.md` (`e710cbd`).  
**Evidence Policy:** Zero weights committed to Git; zero retraining/fine-tuning; zero fabricated metrics. No model is classified `usable` without a verified load + synthetic inference test.

---

## 1. Local Environment & Inspection Constraints
- **Google Drive Mount:** Absent locally (`C:\` only).
- **GPU / ML Runtime:** No CUDA GPU (`nvidia-smi` unavailable); `torch`, `transformers`, `accelerate`, `bitsandbytes`, and `huggingface_hub` are not installed locally.
- **Load + Inference Outcome:** Could not execute local model loading on Drive weights in this environment (`03`, `04`, `07`, `08` -> `FAIL` locally; `05`, `06` -> `NOT_FOUND` in Drive).

---

## 2. Audit Summary Table (Models 03–08)

| Model | Drive Path | Format & Size | Base Model | Tokenizer / Label Map | Recorded Metrics (Synthetic vs. Real) | Est. RAM / VRAM | Load Test | Readiness (`AI_MODEL_REGISTRY`) | Classification |
|---|---|---|---|---|---|---|---|---|---|
| **03_language_id** | `/content/drive/MyDrive/medscribe/models/lid_xlsr_free/` | HF `Wav2Vec2ForSequenceClassification`; size `UNKNOWN` | `wav2vec2-xls-r-300m` (`UNKNOWN` rev) | Processor `UNKNOWN`; labels `["en","hi","mr","hi_en"]` | **Synthetic:** `test_acc=0.6463`, `macro_f1=0.5821`, **`hi_en` `1/39`**; **Real:** `NOT_EVALUATED` | ~1.4 GB RAM / >= 2 GB VRAM | `FAIL` (no Drive/torch) | `CHECKPOINT PRESENT` | **`unusable`** (Hinglish failure; `DEC-05` optional non-blocking only) |
| **04_clinical_ie_multitask** | `/content/drive/MyDrive/medscribe/models/clinical_ie_free/best.pt` | PyTorch `.pt` (`1.11 GB`) | `xlm-roberta-base` | Tokenizer `UNKNOWN`; NER+assertion map `UNKNOWN` | **Synthetic:** `dev macro-F1=1.0000` at epoch 0 (overfit suspected); **Real:** `NOT_EVALUATED` | ~1.2 GB RAM / >= 2 GB VRAM | `FAIL` (no Drive/torch) | `CHECKPOINT PRESENT` | **`unverified`** (no verified load/inference test) |
| **05_soap_generation** | `/content/drive/MyDrive/medscribe/notebooks/05_soap_qlora.ipynb` | **NONE** (`0 bytes`) | `Qwen/Qwen2.5-1.5B` (intended) | `false` / N/A | **Synthetic:** `FAILED_NO_CHECKPOINT` (`NameError` in Drive); **Real:** `NOT_EVALUATED` | ~4 GB RAM / >= 4 GB VRAM | `NOT_FOUND` | `NOTEBOOK AVAILABLE` | **`unusable`** (no checkpoint saved) |
| **06_faithfulness_verifier** | `/content/drive/MyDrive/medscribe/notebooks/06_faithfulness_verifier.ipynb` | **NONE** (`0 bytes`) | XLM-R (intended) | `false` / 2-way skeleton (missing 3-way `NOT_ESTABLISHED`) | **Synthetic:** `UNEXECUTED_NO_CHECKPOINT`; **Real:** `NOT_EVALUATED` | ~1.2 GB RAM / >= 2 GB VRAM | `NOT_FOUND` | `NOTEBOOK AVAILABLE` | **`unusable`** (unexecuted; no checkpoint) |
| **07_transcript_postprocessor** | `/content/drive/MyDrive/medscribe/models/postproc_mt5_free/final/` | HF dir (`1.20 GB`) | `google/mt5-small` | Tokenizer `UNKNOWN`; N/A seq2seq | **Synthetic:** `eval_loss=1.24e-07` at step 1600; **Real:** `NOT_EVALUATED` | ~1.3 GB RAM / >= 2 GB VRAM | `FAIL` (no Drive/torch) | `CHECKPOINT PRESENT` | **`unverified`** (disabled by default; not load-tested locally) |
| **08_concept_normalizer** | `/content/drive/MyDrive/medscribe/models/concept_normalizer_free/final/` | HF dir (`471 MB`) | `BertModel` (`hidden_size=384`) | Tokenizer `UNKNOWN`; concept index `UNKNOWN` | **Synthetic:** `recall@1=0.85`, failure `"chakkar" -> ("symptom: diarrhea", 0.28)`; **Real:** `NOT_EVALUATED` | ~650 MB RAM / >= 1.5 GB VRAM | `FAIL` (no Drive/torch) | `CHECKPOINT PRESENT` | **`unverified`** (candidates-only; semantic failure observed; not load-tested locally) |

---

## 3. Conclusions
- **Usable:** **0** of models `03`–`08` pass the requirement for a verified load + synthetic inference test.
- **Unusable (`03`, `05`, `06`):** `03` fails code-switched Hinglish (`1/39` per `DEC-05`), and `05`/`06` produced no saved checkpoints (`NOT_FOUND`).
- **Unverified (`04`, `07`, `08`):** Checkpoints exist in Drive per `e710cbd` (`CHECKPOINT PRESENT`), but remain unverified until loaded and benchmarked on a Colab/GPU host with Drive mounted.
