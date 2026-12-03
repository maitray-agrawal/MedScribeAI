# Synthetic Multilingual ASR Benchmark Results — Ticket A4.2 (`docs/ASR_BENCHMARK_RESULTS_A4_2.md`)

> **Canonical References:** [PROJECT_BRAIN.md](../PROJECT_BRAIN.md) | [docs/ASR_BENCHMARK_A4.md](ASR_BENCHMARK_A4.md) | [docs/ASR_SYNTHETIC_DATASET_A4_1.md](ASR_SYNTHETIC_DATASET_A4_1.md) | [CHANGES.md](../CHANGES.md)
> **Core Principle:** Every metric below is directly measured from live Google Colab execution. Unmeasured or blocked models are explicitly reported rather than fabricated. **A synthetic benchmark is an engineering evaluation, not proof of real-world clinical ASR safety.**

---

## 1. Execution Summary & Environment

Executed in Google Colab with Google Drive mounted (`/content/drive/MyDrive/MedScribeAI_Evaluation`) against repository commit `cdef1b337aecf2f6caa0f26e572b67bbaf2b3e0e` on branch `feature/developer-a-a1-online-only`:

| Field | Measured Runtime Value |
|---|---|
| **Execution Timestamp (UTC)** | `2026-12-03T17:03:05Z` |
| **Platform / OS** | `Linux-6.6.159+-x86_64-with-glibc2.39` |
| **Hardware** | **2 vCPU**, **12.67 GB RAM**, **CPU-only** (`cuda_available: false`, `gpu_name: null`) |
| **Python** | `3.13.18` |
| **Core Packages** | `torch==2.14.1+cpu`, `torchaudio==2.11.0+cpu`, `faster-whisper==1.2.1`, `transformers==5.23.0`, `huggingface_hub==1.33.0`, `soundfile==0.14.0`, `psutil==5.9.5`, `edge-tts==7.4.2` |
| **Audio Preprocessing** | `16,000 Hz`, mono, `PCM_16` WAV (passed to `faster-whisper` as `float32` `np.ndarray` via `soundfile` to avoid Colab PyAV `metadata_errors` incompatibility) |

---

## 2. Synthetic Dataset Execution & Audio Validity (`02b_synthetic_asr_dataset.ipynb`)

- **TTS Engine Used:** `edge-tts==7.4.2` (Microsoft Edge online neural voices; `LGPL-3.0` wrapper / Microsoft service terms).
  - *Why `edge-tts` instead of `indic-parler-tts`:* The connected Colab runtime was CPU-only (`CUDA: False`) with `transformers==5.23.0`; `edge-tts` supported all four language categories (`en`, `hi`, `mr`, `hi-en`) on CPU.
  - *Multi-speaker caveat:* `edge-tts` provides 6 distinct English voices (`en-IN-*`, `en-GB-*`, `en-US-*`), while `hi-IN` and `mr-IN` provide 2 base neural voices each (`hi-IN-SwaraNeural`/`MadhurNeural`, `mr-IN-AarohiNeural`/`ManoharNeural`), differentiated across `test_held_out` speakers using explicit rate/pitch prosody parameters (`±5%` rate, `±2Hz` pitch).
- **Generation Outcome:**
  - Initial run synthesized **91 / 96** files (`5` `hi-en` utterances experienced transient `edge-tts` WebSocket `close code 1006` connection drops).
  - Retrying the `5` failed rows succeeded cleanly: **96 / 96 (`32 dev`, `64 test_held_out`) valid WAV files** verified on Google Drive.
- **Audio & Split Verification:**
  - Readability / `16,000 Hz` sample rate / non-silence RMS / SHA-256 checks: **0 invalid/corrupted files** out of 96.
  - Total synthetic audio duration: **`538.35 s`** (`en`: 24 files, 4.10–9.12s, 129.77s; `hi`: 24 files, 4.01–7.27s, 134.95s; `mr`: 24 files, 3.67–6.70s, 125.45s; `hi-en`: 24 files, 4.49–10.51s, 148.18s).
  - Leakage check (`dev_manifest.jsonl` vs `held_out_manifest.jsonl`): **0 speaker, 0 consultation, 0 transcript, and 0 audio hash overlaps** (`Excluded: 0`).

---

## 3. Model Status, Revisions & Blockers (`02a_asr_benchmark.ipynb`)

| Model | HF ID & Revision SHA | License | Execution Status | Device / Compute |
|---|---|---|---|---|
| **faster-whisper small** | `Systran/faster-whisper-small` @ `536b0662742c02347bc0e980a01041f333bce120` | MIT | **EVALUATED (64 / 64 held-out samples)** | `cpu` / `int8` |
| **AI4Bharat IndicConformer** | `ai4bharat/indic-conformer-600m-multilingual` @ `2a77d305038dfc502fd9464e7d028b90381976cb` | MIT | **FAILED / BLOCKED** (`401 Client Error: Gated Repo`) | N/A |

- **IndicConformer Blocker Details:** Accessing `ai4bharat/indic-conformer-600m-multilingual` failed during `AutoModel.from_pretrained(...)` with `OSError: You are trying to access a gated repo... 401 Client Error` because `HF_TOKEN` was not present in Colab secrets (`SecretNotFoundError: Secret HF_TOKEN does not exist`). Additionally, `"en"` (`16` samples) is outside IndicConformer's IN-22 language list and would be marked `skipped` even when authenticated. **No metrics are reported or fabricated for IndicConformer.**

---

## 4. Measured Benchmark Results — `Systran/faster-whisper-small` (`cpu` / `int8`)

Peak Process RSS: **`2,736.27 MB`** | Python `tracemalloc` Peak: **`11.29 MB`** | CUDA VRAM: **`None` (CPU runtime)** | Skipped/Failed samples: **`0`**.

| Scope | Samples | Audio (s) | Infer (s) | Mean Latency (s) | p95 Latency (s) | RTF | WER | CER | Med-Entity Err (Err/Tot) | Negation Err (Err/Tot) |
|---|---|---|---|---|---|---|---|---|---|---|
| **OVERALL** | **64** | **370.80** | **1,390.78** | **21.73** | **51.36** | **3.7507** | **0.6651** | **0.4366** | **0.6263** (`62/99`) | **0.5000** (`9/18`) |
| `en` | 16 | 87.96 | 297.07 | 18.57 | 28.33 | 3.3774 | **0.1338** | **0.0407** | **0.2778** (`10/36`) | **0.0000** (`0/5`) |
| `hi` | 16 | 93.62 | 199.92 | 12.50 | 13.88 | 2.1354 | **0.5829** | **0.4067** | **1.0000** (`11/11`) | **0.5000** (`2/4`) |
| `mr` | 16 | 85.94 | 447.50 | 27.97 | 127.64 | 5.2068 | **1.1840** | **0.5474** | **1.0000** (`12/12`) | **0.5000** (`2/4`) |
| `hi-en` | 16 | 103.27 | 446.29 | 27.89 | 69.40 | 4.3215 | **0.8523** | **0.7707** | **0.7250** (`29/40`) | **1.0000** (`5/5`) |

---

## 5. Clinical Error Analysis (Verbatim Raw ASR Examples — No LLM Correction)

### 5.1 Dangerous Clinical Meaning / Dosage / Hallucination Failures
1. **Marathi Dosage Corruption + Token Loop (`syn_eval_mr_006`, WER `2.857`):**
   - **REF:** `मेटफॉर्मिन 1000mg जेवणानंतर सकाळ संध्याकाळ चालू ठेवा.`
   - **HYP:** `Metformin baren ू 100 mg ू ू ू ू ू ू ू ू ू ू ू ू ू ू ू`
   - **Clinical Impact:** **HIGH** — `1000mg` was corrupted to `100 mg` (10x underdose), frequency/meal timing vanished, and decoder entered a repetitive character loop.
2. **Hinglish Complete Negation & Symptom Drop (`syn_eval_hien_012`, WER `1.000`):**
   - **REF:** `Vomiting nahi hai lekin watery diarrhea subah se chaar baar hua.`
   - **HYP:** `वाम्तिंर को भी बबाहा.`
   - **Clinical Impact:** **HIGH** — Both `"nahi hai"` negation and `"watery diarrhea ... chaar baar"` were completely lost.
3. **Marathi Script Hallucination (`syn_eval_mr_015`, WER `2.250`):**
   - **REF:** `ऑक्सिजन पातळी 99% आणि वजन 70 kg तपासले.`
   - **HYP:** `මූ්ාවකධු දු සවහාණු‰, ොන ධඩ්ාකාව වාඐවක්භලිwඨ, ව෫තබාතුක කරසෙලිෙේ.`
   - **Clinical Impact:** **HIGH** — Whisper hallucinated non-Marathi Sinhala script; both SpO2 (`99%`) and weight (`70 kg`) were destroyed.
4. **Drug Name Splitting & Garbling (`en`, `hi`, `mr`, `hi-en`):**
   - `syn_eval_en_006`: `Metformin` → `met from in`
   - `syn_eval_en_008`: `Amoxicillin` → `a Moxicillin`
   - `syn_eval_en_015`: `Diclofenac` → `declofenac`
   - `syn_eval_hi_008`: `एमोक्सिसिलिन 250mg` → `तेमूख सिसिलिन दाई सो मिल्ली ग्राम` (drug name garbled)
   - `syn_eval_hien_008`: `Amoxicillin 500mg TID for 7 days...` → `अमोख सी सीलिन पाज सो मिल्ली ग्राम ती अईदी फार साथ देईईईईईईई के लिए देंगे.`
5. **Vital Measurements & Units (`en`, `hi`, `mr`, `hi-en`):**
   - `syn_eval_en_010`: `148/92 mmHg ... SpO2 98%` → `148-92 mmHg ... sp0298%`
   - `syn_eval_hi_011`: `रक्तचाप 154/94 mmHg ... 92 bpm` → `रक्ट्चाप एक सो चोवन बता चोरानवे मैंजी ... बानवे बीपी` (`mmHg` and `bpm` garbled)
   - `syn_eval_hien_011`: `BP 156/94 mmHg` → `भीपी 156 by 94 mmhg`
6. **Hindi Symptom Corruption Under Negation (`syn_eval_hi_012`):**
   - **REF:** `उल्टी और दस्त नहीं हैं, केवल जोड़ों में हल्का दर्द है।`
   - **HYP:** `उल्ती और दस नहीं है, केवल जोरो में हल्का दर्द है.` (`दस्त` [diarrhea] became `दस` [ten]).
7. **Allergy Term Drift (`syn_eval_hi_009`, `syn_eval_mr_009`, `syn_eval_hien_010`):**
   - `"एलर्जी"` / `"अॅलर्जी"` transcribed as `"अलर्जी"` / `"आलरजी"` / `"अलरजी"` (negation `"नहीं"` preserved, but strict Devanagari orthography mismatch penalized exact matching).

### 5.2 Important Evaluation Caveat: Script & Number-Format Mismatches
- **Hinglish (`hi-en`) Script Mismatch:** `hi-en` references are written in Romanized Latin script (`"Chest pain bilkul nahi hai..."`), whereas `faster-whisper` (`language=None`) auto-detected Hindi and transcribed in Devanagari (`"चेस्ट पेन बिल्कुल नहीं है..."` on `syn_eval_hien_003`). Although `"बिल्कुल नहीं है"` preserved the negation acoustically, cross-script token matching caused `WER = 1.000` and `neg_err = 1/1`.
- **Spoken vs. Compact Units (`5mg` vs `5 mg` / `50 milligrams` / `पांच मिलीग्राम`):** On `en`, `5mg`→`5 mg` (`syn_eval_en_007`) and `20mg`→`20 milligrams` (`syn_eval_en_016`) caused entity mismatches even though the numeric dose and unit were preserved; similarly in `hi` (`1000mg` → `एक हसार मिल्ली ग्राम` on `syn_eval_hi_006`).

---

## 6. Drive Output Artifacts Exported

All artifacts were exported to `/content/drive/MyDrive/MedScribeAI_Evaluation/results/02a_asr_benchmark/` (and datasets to `/content/drive/MyDrive/MedScribeAI_Evaluation/datasets/`) and **not** committed to Git:
- `metrics.json`
- `predictions.jsonl`
- `model_metadata.json`
- `error_analysis.json`
- `per_language_results.csv`
- `datasets/dataset_metadata.json`, `datasets/dev_manifest.jsonl`, `datasets/held_out_manifest.jsonl`

---

## 7. Next Steps & Limitations
1. **Unblock IndicConformer:** Grant Hugging Face access to `ai4bharat/indic-conformer-600m-multilingual`, set `HF_TOKEN` in Colab Secrets, and re-run `02a_asr_benchmark.ipynb` on a T4 GPU runtime for fair side-by-side comparison on `hi`, `mr`, and `hi-en`.
2. **Evaluator Improvement Candidate:** Add script-aware transliteration/unit normalization (`5 mg` == `5mg` == `5 milligrams`) as a separate normalized metric alongside strict raw WER/CER so orthographic spacing doesn't mask true clinical accuracy.
3. **Real-World Gap:** These numbers are measured on synthetic `edge-tts` speech only; Marathi (`WER 118.4%` with hallucinations) and Hinglish (`WER 85.2%` with clinical drops) show clear risks in `faster-whisper-small`, but consented real-world clinical audio is still required before selecting a production ASR model.
