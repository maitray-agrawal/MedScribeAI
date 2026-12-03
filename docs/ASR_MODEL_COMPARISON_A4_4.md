# MedScribeAI — A4.4 Multilingual ASR Model Comparison (`docs/ASR_MODEL_COMPARISON_A4_4.md`)

> **Evaluated Branch:** `work/asr-model-research` | **Dataset:** Frozen 64-sample `test_held_out` (`16` each: `en`, `hi`, `mr`, `hi-en`, zero overlap with Drive `medscribe/data` verified)  
> **Hardware Profile:** Google Colab CPU (`2` vCPU, `12.67 GB` RAM, `int8`, `CUDA available: False`)

---

## 1. Candidate Inventory & Execution Status

| Candidate Model | Source / Revision | License | Status | Notes |
|---|---|---|---|---|
| `Systran/faster-whisper-small` | HF `536b0662742c02347bc0e980a01041f333bce120` | MIT | **EVALUATED (64/64)** | A4.2 CPU `int8` baseline (`mean 21.73s`, `RTF 3.7507`, peak RSS `2736.27 MB`). |
| `vaidhya_asr/whisper_ct2_int8` | Drive LoRA `openai/whisper-small` (`r=32, alpha=64`, merged & CTranslate2 `int8`, `248 MB`) | MIT base / internal LoRA | **EVALUATED (64/64)** | Executed on identical 64 held-out WAVs in Colab CPU (`mean 12.97s`, `RTF 2.2391`, peak RSS `4114.70 MB`). |
| `faster-whisper-large-v3-turbo` | HF `Systran/faster-whisper-large-v3-turbo` | MIT | **BLOCKED** | Requires CUDA T4+ GPU (`CUDA available: False`; CPU execution exceeds timeout). |
| `faster-whisper-medium` | HF `Systran/faster-whisper-medium` | MIT | **BLOCKED** | Requires CUDA GPU for 64-sample latency budget (`CUDA available: False`). |
| `ai4bharat/indic-conformer-600m-multilingual` | HF `2a77d305038dfc502fd9464e7d028b90381976cb` | MIT | **BLOCKED** | `401 Client Error: Gated Repo` (`HF_TOKEN` unset in secrets; `en` unsupported). |

---

## 2. Side-by-Side Comparison (`64` Frozen Held-Out Utterances, CPU `int8`)

### Overall Pooled Metrics (64 Samples)

| Metric | `Systran/faster-whisper-small` | `vaidhya_asr/whisper_ct2_int8` | Winner / Safety Observation |
|---|---:|---:|---|
| **Strict WER / CER** | `0.6651` / `0.4366` | **`0.5434` / `0.4159`** | `vaidhya_asr` (`-12.2` pts WER) |
| **Normalized WER / CER** | `0.5551` / `0.3776` | **`0.4314` / `0.3455`** | `vaidhya_asr` (`-12.4` pts WER) |
| **Script-Aware WER / CER** | `0.4555` / `0.2235` | **`0.3183` / `0.1577`** | `vaidhya_asr` (`-13.7` pts WER) |
| **Medication Exact (Norm / Script)** | `14/31` (`45.2%`) / `14/31` | **`15/31` (`48.4%`) / `16/31` (`51.6%`)** | Slight edge to `vaidhya_asr` |
| **Dosage + Unit Exact (Norm)** | `15/26` (`57.7%`) | **`22/26` (`84.6%`)** | `vaidhya_asr` (fixes `mr` dosage wording) |
| **Vital Sign Exact (Norm)** | **`10/25` (`40.0%`)** | `5/25` (`20.0%`) | **`faster-whisper-small`** (`vaidhya_asr` drops decimals/slashes!) |
| **Negation Audited Clauses (Script)** | `18/25` (`72.0%`) | **`19/25` (`76.0%`)** | Slight edge to `vaidhya_asr` |
| **Foreign Script / Repetition Rate** | `3.1%` / `3.1%` | **`0.0%` / `0.0%`** | `vaidhya_asr` eliminated Sinhala & Arabic script glitches |
| **Mean Latency / p95 / RTF** | `21.73s` / `51.36s` / `3.7507` | **`12.97s` / `19.95s` / `2.2391`** | `vaidhya_asr` `1.68x` faster |

### Per-Language Breakdown

| Language | `faster-whisper-small` (Norm / Script WER, Vital, Dose, Neg) | `vaidhya_asr/whisper_ct2_int8` (Norm / Script WER, Vital, Dose, Neg) |
|---|---|---|
| **`en` (16)** | WER **`0.0667` / `0.0667`**, Vital **`5/7`**, Dose `7/7`, Neg **`7/8`** | WER `0.0848` / `0.0848`, Vital `4/7`, Dose `7/7`, Neg `6/8` |
| **`hi` (16)** | WER `0.4505` / `0.4341`, Vital `0/6`, Dose `3/6`, Neg `5/6` | WER **`0.2912` / `0.2857`**, Vital **`1/6`**, Dose **`5/6`**, Neg **`6/6`** |
| **`mr` (16)** | WER `1.0758` / `0.9773`, Vital `0/6`, Dose `1/6`, Neg `3/6` | WER **`0.3712` / `0.3409`**, Vital `0/6`, Dose **`4/6`**, Neg **`5/6`** |
| **`hi-en` (16)** | WER **`0.7228` / `0.4511`**, Vital **`5/6`**, Dose `4/7`, Neg **`3/5`** | WER `0.9239` / `0.5435`, Vital **`0/6`**, Dose **`6/7`**, Neg `2/5` |

---

## 3. Clinical Safety Takeaway (Why Both Require `ASRAdapter` Flagging)

1. **`vaidhya_asr` Decimal & Vital Regression:** Trained on normalized/punctuation-stripped synthetic transcripts, `vaidhya_asr/whisper_ct2_int8` dropped decimal points (`36.8 C` -> `"368 c"` on `en_001`, `36.7 C` -> `"367c"` on `hien_001`) and slashes (`148/92` -> `"148 slash 92"`), dropping overall vital accuracy from `40%` to `20%` (`0/6` on `hi-en`).
2. **`vaidhya_asr` Critical 10x Overdose (`syn_eval_hi_008`):** Transcribed `एमोक्सिसिलिन 250mg` as **`केमुक सिसिलिन 2500 मिली ग्राम`** (10x overdose).
3. **`faster-whisper-small` Critical Hazards:** `mr_006` (`1000mg` -> `100 mg` + `"ू"` loop), `mr_015` (Sinhala hallucination), `hi_003` (Arabic characters), `hi_011` (`bpm` -> `बीपी`), `hi_012` (`दस्त` -> `दस`).
4. **Conclusion:** Neither model can run unguarded; [asr_adapter.py](file:///C:/Users/agraw/OneDrive/Desktop/MedScribeAI-main/worktrees/asr-model-research/evaluation/asr_adapter.py) (`ASRAdapter` + `TranscriptQualityDetector`) preserves `raw_transcript` verbatim and flags suspicious doses, foreign scripts, repetition loops, and slow decoding for mandatory clinician review. GPU benchmarking of `large-v3-turbo` and gated `IndicConformer` remains required before production selection.
