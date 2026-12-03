# ASR Pretrained Benchmark Protocol — Ticket A4 (`docs/ASR_BENCHMARK_A4.md`)

> **Canonical References:** [PROJECT_BRAIN.md](../PROJECT_BRAIN.md) | [docs/AI_MODEL_REGISTRY.md](AI_MODEL_REGISTRY.md) | [CHANGES.md](../CHANGES.md)

---

## 1. Objective & Scope

Ticket A4 establishes a **reproducible Google Colab evaluation harness** comparing two pretrained open-weight ASR models—without fine-tuning, LoRA training, LLM post-correction, or production code changes:

| Model Candidate | Hugging Face Model ID | License | Scope Notes |
|---|---|---|---|
| **faster-whisper small** | `Systran/faster-whisper-small` | MIT | Multilingual Whisper (`en`, `hi`, `mr`, auto-detect for `hi-en`) via CTranslate2 |
| **AI4Bharat IndicConformer** | `ai4bharat/indic-conformer-600m-multilingual` | MIT | 600M hybrid CTC/RNNT across 22 scheduled Indian languages (`hi`, `mr`; `hi-en` tested with `"hi"` decoding; `"en"` outside IN-22 and explicitly logged as `skipped`) |

**Artifacts Added:**
- [notebooks/02a_asr_benchmark.ipynb](../notebooks/02a_asr_benchmark.ipynb) — 21-cell Google Colab benchmark notebook
- [evaluation/asr_benchmark_eval.py](../evaluation/asr_benchmark_eval.py) — Unit-tested normalization, leakage validation, WER/CER, medical-entity, negation, and RTF evaluator
- [evaluation/fixtures/synthetic_manifest_sample.jsonl](../evaluation/fixtures/synthetic_manifest_sample.jsonl) — Synthetic-only schema fixture (no audio/PHI)
- [evaluation/tests/test_asr_benchmark_eval.py](../evaluation/tests/test_asr_benchmark_eval.py) — Pytest unit test suite

---

## 2. Dataset Prerequisites & Current Evaluation State (`NOT_EVALUATED`)

**Current Repository Audit:** Zero held-out audio files, consented consultation recordings, or ASR ground-truth datasets exist in this repository. Therefore, **no audio benchmark metrics have been measured or fabricated**.

To run the benchmark in Google Colab, provide a JSONL manifest (`held_out_manifest.jsonl`) with consented or synthetic audio across **four language categories** (`en`, `hi`, `mr`, `hi-en`) where every row includes:
- `sample_id`, `audio_path`, `reference_text`, `language` (`en | hi | mr | hi-en`)
- `speaker_id`, `consultation_id` (used to enforce speaker/consultation-level separation from any dev/train manifest)
- `split` (`test_held_out` / `held_out` / `test`)
- `source`, `license`, `consent_or_synthetic` (`synthetic` or `consented`)
- Optional clinical ground-truth lists: `medical_entities`, `negated_terms`

---

## 3. Explicit Evaluation Methodologies

1. **Text Normalization:** Unicode `NFC`, lowercasing, punctuation stripping while preserving Devanagari (`U+0900–U+097F`), numeric slashes (`158/96`, `80/480mg`), and decimals (`38.9`).
2. **WER & CER:** Exact Levenshtein edit distance over normalized words (`WER`) and non-space characters (`CER`), reported overall and per-language.
3. **Medical-Entity Error Rate:**
   - Uses `medical_entities` from the manifest when annotated; otherwise extracts normalized clinical entities deterministically (medications, dosages/units, frequencies/durations, vitals/measurements, common symptoms/allergies).
   - Counts missed/altered reference entities divided by total reference entities (`null` if denominator is `0`).
4. **Negation Error Rate:**
   - Uses `negated_terms` from the manifest when annotated; otherwise captures a symmetric ±2-token window around English (`no`, `not`, `denies`, `without`, `negative for`, `never`, `none`) and Hindi/Marathi/Hinglish (`nahi`, `nahin`, `na`, `नहीं`, `नाही`, `बिना`, `नकार`) cues so both pre-nominal and post-nominal negations are covered.
   - Counts dropped or flipped negations divided by total reference negations (`null` if denominator is `0`).
5. **Latency, RTF & Memory:** Wall-clock inference time, `RTF = total_inference_seconds / total_audio_seconds`, process RSS, Python `tracemalloc` peak, and CUDA peak VRAM (`torch.cuda.max_memory_allocated()`).

---

## 4. Running in Google Colab

1. Upload or mount your consented/synthetic held-out audio & `held_out_manifest.jsonl` in Google Drive (e.g., `/content/drive/MyDrive/MedScribeAI_Evaluation/datasets/`).
2. Clone `feature/developer-a-a1-online-only` (or open `notebooks/02a_asr_benchmark.ipynb` in Colab with a T4 GPU runtime).
3. Configure `MEDSCRIBE_DRIVE_ROOT` / `MEDSCRIBE_HELD_OUT_MANIFEST` / `MEDSCRIBE_DEV_MANIFEST` (optional) / `MEDSCRIBE_EVAL_OUTPUT_DIR` if using custom Drive folders.
4. Run all cells. The notebook exports `metrics.json` and `predictions.jsonl` to `output_dir`.
5. Do **not** recommend LoRA fine-tuning unless agreed clinical quality thresholds are defined and missed by the measured results.
