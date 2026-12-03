# MedScribe Lite — A4.3 ASR Evaluation Audit, Script Normalization & Clinical Error Analysis

> **Ticket:** A4.3 — ASR Evaluation Audit, Script Normalization and Clinical Error Analysis  
> **Audited Model Baseline:** `Systran/faster-whisper-small` (HF rev `536b0662742c02347bc0e980a01041f333bce120`, `cpu` / `int8`, `language=None` auto-detect on `hi-en`)  
> **Dataset Scope:** Synthetic multilingual ASR corpus from A4.1/A4.2 (`32` `dev` preserved untouched + `64` `test_held_out` across `en`, `hi`, `mr`, `hi-en`)  
> **Audit Policy:** Original A4.2 Drive results and manifests are preserved verbatim and unmodified; no models were fine-tuned, no `test_held_out` tuning was performed, and raw ASR transcripts are never rewritten with LLMs.

---

## 1. Preserved A4.2 Dataset & Original Benchmark Results (Unchanged)

All A4.2 artifacts on Google Drive (`/content/drive/MyDrive/MedScribeAI_Evaluation`) were inspected directly via checksums and remain untouched:

### 1.1 Verified A4.2 Drive Artifact Checksums & Audio Corpus Integrity

- **Audio WAV corpus (`datasets/audio/**/*.wav`):** `96` files (`32` `dev` + `64` `test_held_out`), total size `17,234,496` bytes, combined manifest-ordered SHA-256 `d5ddb0cef6ad4ff7ba23543a4a9ddb60c4450cc08d229c5af6e9edd066290df7`.

| Drive Artifact Path | Size (Bytes) | SHA-256 |
|---|---|---|
| `datasets/dataset_metadata.json` | 1,547 | `64a203d0bf2bed4e9f7b418add8c99bd9df847e44db6de5bbf36a55517ae169a` |
| `datasets/dev_manifest.jsonl` | 33,902 | `1ee461c7bbc42904d0bbac694c929d9a5e7a014c1731b8a1a95ce7762e583ce2` |
| `datasets/held_out_manifest.jsonl` | 68,189 | `d790d47e8ccbf97fddba62ee7737e2bc0636d2928eb6dc326497156a15a6599f` |
| `results/02a_asr_benchmark/metrics.json` | 6,107 | `da4c84eadc9b59c8728b97b914f58d435d7de0975aa8cd0940fda4cd5137ce0d` |
| `results/02a_asr_benchmark/predictions.jsonl` | 67,327 | `02d6c2e4166bf947e3dbd8d66bbc3344fc7f42aa88098990767a9c64de22b991` |
| `results/02a_asr_benchmark/error_analysis.json` | 27,760 | `94d301f228e44bb2e9c92977e70b47d69984681705c3cf87b4c761ff49f899f5` |
| `results/02a_asr_benchmark/model_metadata.json` | 1,343 | `0b8d8e9c85734d83ac7b871a1f95491a4ca1d80f0104f9e50f5c6986feb0aa22` |
| `results/02a_asr_benchmark/per_language_results.csv` | 633 | `1caf09a9b1d9ab608f064aeed7c7bef8840b5672ee5f6f802cb230c2d3d3182d` |

A verified text-only snapshot of all 64 held-out predictions and Drive checksums is committed at [a4_2_predictions_snapshot.jsonl](file:///C:/Users/agraw/OneDrive/Desktop/MedScribeAI-main/MedScribeAI/evaluation/fixtures/a4_2_predictions_snapshot.jsonl) and [a4_2_drive_checksums.json](file:///C:/Users/agraw/OneDrive/Desktop/MedScribeAI-main/MedScribeAI/evaluation/fixtures/a4_2_drive_checksums.json).

### 1.2 Original A4.2 Benchmark Summary (Unmodified)

- `ai4bharat/indic-conformer-600m-multilingual` (`2a77d305038dfc502fd9464e7d028b90381976cb`): **`FAILED`** (`401 Client Error: Gated Repo`, no `HF_TOKEN` present).
- `Systran/faster-whisper-small` (`cpu` / `int8`, `370.800s` total held-out audio, `1390.777s` inference, mean latency `21.7309s`, p95 latency `51.3551s`, RTF `3.7507`):
  - **Overall pooled:** WER `0.6651`, CER `0.4366`, Med-Entity Err `0.6263` (`62/99`), Negation Err `0.5000` (`9/18`).
  - **`en` (16):** WER `0.1338`, CER `0.0407`, Med-Entity Err `0.2778` (`10/36`), Negation Err `0.0000` (`0/5`).
  - **`hi` (16):** WER `0.5829`, CER `0.4067`, Med-Entity Err `1.0000` (`11/11`), Negation Err `0.5000` (`2/4`).
  - **`mr` (16):** WER `1.1840`, CER `0.5474`, Med-Entity Err `1.0000` (`12/12`), Negation Err `0.5000` (`2/4`).
  - **`hi-en` (16):** WER `0.8523`, CER `0.7707`, Med-Entity Err `0.7250` (`29/40`), Negation Err `1.0000` (`5/5`).

---

## 2. Recomputed Strict Results

Re-running the unmodified [asr_benchmark_eval.py](file:///C:/Users/agraw/OneDrive/Desktop/MedScribeAI-main/MedScribeAI/evaluation/asr_benchmark_eval.py) evaluator locally against the 64-row A4.2 prediction snapshot matches Drive `results/02a_asr_benchmark/metrics.json` **100% bit-for-bit** across every language and metric (zero silent discrepancies):

| Scope | N | Strict WER (`edits/ref_words`) | Strict CER (`edits/ref_chars`) | Manifest Entity Err | Manifest Negation Err |
|---|---:|---:|---:|---:|---:|
| `en` | 16 | `0.1338` (`21/157`) | `0.0407` (`32/787`) | `0.2778` (`10/36`) | `0.0000` (`0/5`) |
| `hi` | 16 | `0.5829` (`102/175`) | `0.4067` (`268/659`) | `1.0000` (`11/11`) | `0.5000` (`2/4`) |
| `mr` | 16 | `1.1840` (`148/125`) | `0.5474` (`341/623`) | `1.0000` (`12/12`) | `0.5000` (`2/4`) |
| `hi-en` | 16 | `0.8523` (`150/176`) | `0.7707` (`605/785`) | `0.7250` (`29/40`) | `1.0000` (`5/5`) |
| **Overall (Pooled Micro)** | **64** | **`0.6651` (`421/633`)** | **`0.4366` (`1246/2854`)** | **`0.6263` (`62/99`)** | **`0.5000` (`9/18`)** |
| **Macro-Avg (4 Languages)** | **4x16** | **`0.6882`** | **`0.4413`** | — | **`0.5000` (acc `50.0%`)** |

---

## 3. Normalized Evaluation Pipeline & Results

Raw ASR transcripts are always preserved verbatim. [audit_asr_eval.py](file:///C:/Users/agraw/OneDrive/Desktop/MedScribeAI-main/MedScribeAI/evaluation/audit_asr_eval.py) applies six explicitly documented normalization rules (`NORMALIZATION_RULES`) that **never alter clinical meaning** while preserving hazardous errors (`1000mg` vs `100 mg`, `148/92` vs `148-92`, `सात` vs `साथ`, `पाज` vs `पांच`):

1. **`unicode_nfc_zero_width`:** Unicode NFC + zero-width character (`U+200B..U+200D`, `U+FEFF`) removal.
2. **`punctuation_and_whitespace`:** Strip sentence punctuation and Devanagari `।`/`॥`; preserve decimal dots (`36.8`) and BP slashes (`148/92`); split hyphens so `148-92` remains penalized relative to `148/92`.
3. **`number_unit_separation`:** Separate joined digits and units (`5mg` -> `5 mg`, `36.7c` -> `36.7 c`, `98%` -> `98 percent`, `68kg` -> `68 kg`).
4. **`canonical_clinical_units`:** Map exact non-corrupted spoken unit spellings (`milligram(s)` -> `mg`, `kilogram(s)`/`kgs` -> `kg`, `%`/`पर्सेंट`/`प्रतिशत` -> `percent`, `मिलीग्राम`/`मिली ग्राम`/`मिलिग्राम`/`मिल्ली ग्राम`/`मिलिग्राम्स` -> `mg`, `किलोग्राम`/`किलो ग्राम` -> `kg`, `डिग्री` -> `degree`) while leaving distorted tokens (`म्जी`, `मैंजी`, `पर्षेंट`) unnormalized.
5. **`exact_number_words_to_digits`:** Convert Devanagari digits (`०`..`९`) and unambiguous exact number words (`one` -> `1`, `तीन` -> `3`, `बीस` -> `20`, `पन्नास` -> `50`) to ASCII digits, intentionally excluding homophone errors (`साथ` vs `सात`, `पाज` vs `पाच`).
6. **`script_aware_devanagari_to_latin` (Stage 3 only):** Deterministic Unicode Devanagari-to-Latin transliteration with schwa-aware word endings and symmetric long-vowel folding applied equally to reference and hypothesis.

### Comparison: Strict vs. Normalized vs. Script-Aware Text Metrics

| Language | Strict WER | Normalized WER | Script-Aware WER | Strict CER | Normalized CER | Script-Aware CER |
|---|---:|---:|---:|---:|---:|---:|
| `en` | `0.1338` | `0.0667` (`11/165`) | `0.0667` (`11/165`) | `0.0407` | `0.0077` (`6/778`) | `0.0077` (`6/776`) |
| `hi` | `0.5829` | `0.4505` (`82/182`) | `0.4341` (`79/182`) | `0.4067` | `0.2890` (`189/654`) | `0.2500` (`182/728`) |
| `mr` | `1.1840` | `1.0758` (`142/132`) | `0.9773` (`129/132`) | `0.5474` | `0.4775` (`297/622`) | `0.3754` (`256/682`) |
| `hi-en` | `0.8523` | `0.7228` (`133/184`) | `0.4511` (`83/184`) | `0.7707` | `0.7373` (`581/788`) | `0.2804` (`219/781`) |
| **Overall Pooled** | **`0.6651`** | **`0.5551` (`368/663`)** | **`0.4555` (`302/663`)** | **`0.4366`** | **`0.3776` (`1073/2842`)** | **`0.2235` (`663/2967`)** |
| **Macro-Avg (4L)** | **`0.6882`** | **`0.5789`** | **`0.4823`** | **`0.4413`** | **`0.3779`** | **`0.2284`** |

**Key Audit Finding:**
- In **`en`**, removing unit spacing (`5mg` -> `5 mg`), unit expansion (`kg` -> `kilograms`), and number-word (`one` -> `1`) formatting penalties cut strict WER **in half** (`0.1338` -> `0.0667`) and CER from `0.0407` to `0.0077` (`6/778` chars).
- In **`hi-en`**, normalized CER stayed artificially high (`0.7373`) until **script-aware evaluation** bridged Romanized references and Devanagari hypotheses, dropping `hi-en` CER from `0.7707` to `0.2804` and WER from `0.8523` to `0.4511` without fabricating correctness on truly broken utterances like `syn_eval_hien_012`.

---

## 4. Script-Aware Diagnostics & Foreign-Script Contamination

Across the 64 held-out predictions:
- **Script Mismatch Rate (`16/64` = `25.0%` overall; `14/16` = `87.5%` in `hi-en`):** With `language=None` auto-detection, Whisper transcribed `13` `hi-en` samples mostly/entirely in Devanagari, `1` mixed (`syn_eval_hien_004`), and only `2` in Latin (`syn_eval_hien_006`, `syn_eval_hien_016`).
- **Unexpected Foreign-Script Contamination (`2/64` = `3.1%`):**
  - `syn_eval_hi_003` (`hi`): injected Arabic script characters into Devanagari (`"मरीज"` -> `"मریस"`).
  - `syn_eval_mr_015` (`mr`): collapsed into an entire **Sinhala** script hallucination (`"මූ්ාවකධු ..."`), running `131.7s` and dropping both `SpO2 99%` and `weight 70 kg`.
- **Hindi Interference in Marathi (`mr`):** `7/16` Marathi predictions substituted Hindi copulas/negations (`"आहे"` -> `"है"` / `"ता है"`, `"नाही"` -> `"नहीं"` / `"नही"`).

---

## 5. Clinical Evaluation Metrics & 64-Sample Error Breakdown

### 5.1 Safety-Critical Clinical Slot Accuracies (With Visible Numerators & Denominators)

| Language | Medication Exact (Norm / Script) | Dosage+Unit Exact (Norm) | Vital Sign Exact (Norm) | Negation Manifest (Strict -> Script) | Negation Audited Clauses (Script-Aware) | Manifest Entity F1 (Strict -> Norm) |
|---|---|---|---|---|---|---|
| `en` | `0.6667` (`6/9`) | `1.0000` (`7/7`) | `0.7143` (`5/7`) | `1.0000` (`5/5`) -> `1.0000` (`5/5`) | `0.8750` (`7/8`) | `0.8125` -> `0.9254` (`TP=31,FP=0,FN=5`) |
| `hi` | `0.2500` (`2/8`) | `0.5000` (`3/6`) | `0.0000` (`0/6`) | `0.5000` (`2/4`) -> `0.5000` (`2/4`) | `0.8333` (`5/6`) | `0.0000` -> `0.4286` (`TP=3,FP=0,FN=8`) |
| `mr` | `0.2857` (`2/7`) | `0.1667` (`1/6`) | `0.0000` (`0/6`) | `0.5000` (`2/4`) -> `0.5000` (`2/4`) | `0.5000` (`3/6`) | `0.0000` -> `0.1333` (`TP=1,FP=2,FN=11`) |
| `hi-en` | `0.5714` (`4/7`) | `0.5714` (`4/7`) | `0.8333` (`5/6`) | `0.0000` (`0/5`) -> `0.2000` (`1/5`) | `0.6000` (`3/5`) | `0.3929` -> `0.6441` (`TP=19,FP=0,FN=21`) |
| **Overall Pooled** | **`0.4516` (`14/31`)** | **`0.5769` (`15/26`)** | **`0.4000` (`10/25`)** | **`0.5000` (`9/18`) -> `0.5556` (`10/18`)** | **`0.7200` (`18/25`)** | **`0.5103` -> `0.6968` (`TP=54,FP=2,FN=45`)** |
| **Macro-Avg (4L)** | **`0.4435`** | **`0.5595`** | **`0.3869`** | **`0.5000` -> `0.5500`** | **`0.7021`** | **`0.3013` -> `0.5328`** |

> **Clinical PRF Note:** Under normalized matching against the existing 99 manifest `medical_entities`, pooled Precision = `0.9643` (`54/56`), Recall = `0.5455` (`54/99`), F1 = `0.6968`. Wait-free macro F1 (`2*TP / (2*TP + FP + FN)` per language so `TP=0` scores `0.0` instead of `null` survivorship bias) rises from `0.3013` (strict) to `0.5328` (normalized). See Section 7 for the severe `hi`/`mr` under-annotation limitation in A4.2's manifest.

### 5.2 Structured Clinical Error Taxonomy (All 64 Held-Out Samples Inspected)

Every single held-out sample (`64/64`) was audited and verified in [a4_3_clinical_error_annotations.json](file:///C:/Users/agraw/OneDrive/Desktop/MedScribeAI-main/MedScribeAI/evaluation/fixtures/a4_3_clinical_error_annotations.json) (exported to [a4_3_clinical_errors.jsonl](file:///C:/Users/agraw/OneDrive/Desktop/MedScribeAI-main/MedScribeAI/evaluation/reports/a4_3_clinical_errors.jsonl) and [a4_3_clinical_errors.csv](file:///C:/Users/agraw/OneDrive/Desktop/MedScribeAI-main/MedScribeAI/evaluation/reports/a4_3_clinical_errors.csv)):
- **Total active error events:** `82` (`11` English utterances were clean or formatting-only after normalization, plus `syn_eval_hien_006`).
- **Events changing clinical meaning:** `44 / 82` (`53.7%`)
- **Events requiring mandatory clinician review:** `61 / 82` (`74.4%`)
- **Severity distribution:** `high = 30`, `medium = 29`, `low = 23`

| Error Category | `en` | `hi` | `mr` | `hi-en` | Total |
|---|---:|---:|---:|---:|---:|
| `language_or_script_conversion` | 0 | 1 | 5 | 12 | **18** |
| `medication_name_error` | 3 | 5 | 4 | 3 | **15** |
| `vital_sign_error` | 2 | 6 | 4 | 1 | **13** |
| `symptom_or_condition_error` | 0 | 5 | 4 | 2 | **11** |
| `dosage_or_unit_error` | 0 | 3 | 5 | 1 | **9** |
| `general_word_substitution` | 1 | 1 | 0 | 3 | **5** |
| `allergy_error` | 0 | 2 | 2 | 0 | **4** |
| `unintelligible_or_omitted_speech` | 0 | 0 | 2 | 1 | **3** |
| `frequency_or_duration_error` | 0 | 1 | 0 | 1 | **2** |
| `negation_error` | 0 | 0 | 1 | 1 | **2** |
| `insertion_or_deletion` | 0 | 0 | 0 | 0 | **0** |
| **Total Error Events** | **6** | **24** | **27** | **25** | **82** |

---

## 6. Representative Audited Examples Per Language

### 6.1 English (`en`) — Formatting False Alarms vs. Real Drug/Vital Errors
- **`syn_eval_en_007` (False-positive WER `0.400` -> `0.000` normalized):**  
  - REF: `Increase Amlodipine from 5mg to 10mg once daily at bedtime.`  
  - HYP: `Increase amlodipine from 5 mg to 10 mg once daily at bedtime.`  
  - Diagnosis: Whitespace only; zero clinical error.
- **`syn_eval_en_006` (High-severity drug split, `medication_name_error`):**  
  - REF: `Continue Metformin 1000mg twice daily after breakfast and dinner.`  
  - HYP: `Continue met from in 1000mg twice daily after breakfast and dinner.`  
  - Diagnosis: `Metformin` fragmented into `"met from in"`, breaking downstream NER/interaction checks.
- **`syn_eval_en_010` (Vital format + `O2`->`02` hazard, `vital_sign_error`):**  
  - REF: `Blood pressure is 148/92 mmHg, heart rate 94 bpm, SpO2 98%.`  
  - HYP: `Blood pressure is 148-92 mmHg, heart rate 94 bpm, sp0298%.`  
  - Diagnosis: Hyphenated BP + `sp0298%` fusion requires clinician verification.

### 6.2 Hindi (`hi`) — Drug Distortion, `bpm`->`BP` Confusion, and Symptom-to-Number Flip
- **`syn_eval_hi_008` (High-severity drug, dose, and duration triple failure):**  
  - REF: `एमोक्सिसिलिन 250mg हर आठ घंटे में सात दिन तक दें।`  
  - HYP: `तेमूख सिसिलिन दाई सो मिल्ली ग्राम हर आत कहन्ते में साथ दिन तक दें.`  
  - Diagnosis: `Amoxicillin` -> `"तेमूख सिसिलिन"`, `250mg` -> `"दाई सो"`, `"सात दिन"` (`7 days`) -> `"साथ दिन"` (`with days`).
- **`syn_eval_hi_011` (High-severity vital sign / unit confusion):**  
  - REF: `रक्तचाप 154/94 mmHg और हृदय गति 92 bpm मापी गई।`  
  - HYP: `रक्ट्चाप एक सो चोवन बता चोरानवे मैंजी और रिदाई गती बानवे बीपी मापी गई.`  
  - Diagnosis: `mmHg` distorted to `"मैंजी"`, `bpm` (heart rate) became `"बीपी"` (`BP`).
- **`syn_eval_hi_012` (High-severity symptom corruption under negation):**  
  - REF: `उल्टी और दस्त नहीं हैं, केवल जोड़ों में हल्का दर्द है।`  
  - HYP: `उल्ती और दस नहीं है, केवल जोरो में हल्का दर्द है.`  
  - Diagnosis: `"दस्त"` (`diarrhea`) became `"दस"` (`ten`).

### 6.3 Marathi (`mr`) — 10x Underdose Hazard & Sinhala Hallucination
- **`syn_eval_mr_006` (Critical 10x dosage error + hallucination loop, `126.3s` inference):**  
  - REF: `मेटफॉर्मिन 1000mg जेवणानंतर सकाळ संध्याकाळ चालू ठेवा.`  
  - HYP: `Metformin baren ू 100 mg ू ू ू ू ू ू ू ू ू ू ू ू ू ू ू`  
  - Diagnosis: **`1000mg` transcribed as `100 mg`** (10x dosing hazard) and dosing schedule wiped out by `"ू"` loop.
- **`syn_eval_mr_015` (Complete Sinhala script hallucination, `131.7s` inference):**  
  - REF: `ऑक्सिजन पातळी 99% आणि वजन 70 kg तपासले.`  
  - HYP: `මූ්ාවකධු දු සවහාණු‰, ොන ධඩ්ාකාව වාඐවක්භලිwඨ, ව෫තබාතුක කරසෙලිෙේ.`  
  - Diagnosis: Total loss of `SpO2 99%` and `weight 70 kg`.
- **`syn_eval_mr_010` (`allergy_error`, high severity):**  
  - REF: `सल्फा गोळ्यांची गंभीर अॅलर्जी पूर्वी आढळली आहे.`  
  - HYP: `सल्पा भोयान जे गंभीर आलरजी पुर्वी आदल्या है`  
  - Diagnosis: Allergen `"सल्फा गोळ्यांची"` corrupted to `"सल्पा भोयान जे"`.

### 6.4 Hindi-English Code-Switching (`hi-en`) — Script Inflation vs. Genuine Omission
- **`syn_eval_hien_003` (Pure script conversion — false-positive strict WER `1.000`):**  
  - REF: `Chest pain bilkul nahi hai, bas gale mein kharash hai.`  
  - HYP: `चेस्ट पेन बिल्कुल नहीं है, बस गले में खराश है.`  
  - Diagnosis: Semantically identical and negation preserved; Devanagari-vs-Latin script mismatch caused 100% strict WER/CER/NegErr.
- **`syn_eval_hien_012` (Critical negation + primary symptom loss, `120.0s` inference):**  
  - REF: `Vomiting nahi hai lekin watery diarrhea subah se chaar baar hua.`  
  - HYP: `वाम्तिंर को भी बबाहा.`  
  - Diagnosis: Negation `"nahi hai"` and `"watery diarrhea"` completely lost.

---

## 7. Known Limitations & Proposed Clinical Annotation Format

1. **Manifest Annotation Incompleteness (Explicitly Documented — No Ground Truth Fabricated):**  
   Inspection of [synthetic_asr_dataset.py](file:///C:/Users/agraw/OneDrive/Desktop/MedScribeAI-main/MedScribeAI/evaluation/synthetic_asr_dataset.py) confirms that the A4.2 `medical_entities` (`99` total: `en=36`, `hi-en=40`, `hi=11`, `mr=12`) and `negated_terms` (`18` total) were generated inline with the corpus script rather than by independent clinician annotators:
   - In `hi` and `mr`, non-numeric clinical entities (drugs like `पेरासिटामोल`, `मेटफॉर्मिन`, symptoms like `बुखार`, `मळमळ`, and allergies like `एलर्जी`) were left unannotated (`[]`), artificially depressing strict recall (`0%`) and skewing precision/FP comparisons.
   - Compound negations (e.g., `"No cough or vomiting"`, `"उल्टी और दस्त नहीं हैं"`) annotated only one symptom in `negated_terms`.
   - Sub-span fragments (`"pedal"`, `"दर्द"`, `"edema"`) appeared in `negated_terms`.

2. **Proposed Typed Manual Annotation Format (`.jsonl` for A4.4+):**  
   Before measuring formal cross-model clinical IE Precision/Recall/F1 on Indic languages, annotate `dev` and `test_held_out` manifests independently using one JSON object per line:
   ```json
   {
     "schema_version": "medscribe.clinical_ner.v1",
     "sample_id": "syn_eval_hi_008",
     "language": "hi",
     "reference_text": "एमोक्सिसिलिन 250mg हर आठ घंटे में सात दिन तक दें।",
     "annotator_id": "clinician_a",
     "spans": [
       {"text": "एमोक्सिसिलिन", "start_char": 0, "end_char": 12, "entity_type": "medication", "polarity": "affirmed", "safety_critical": true},
       {"text": "250mg", "start_char": 13, "end_char": 18, "entity_type": "dosage_unit", "polarity": "affirmed", "safety_critical": true},
       {"text": "हर आठ घंटे में", "start_char": 19, "end_char": 33, "entity_type": "frequency", "polarity": "affirmed", "safety_critical": true},
       {"text": "सात दिन", "start_char": 34, "end_char": 41, "entity_type": "duration", "polarity": "affirmed", "safety_critical": true}
     ]
   }
   ```

3. **Synthetic Audio & Single-Model Coverage:**  
   Audio was synthesized cleanly via `edge-tts` (lacking room noise, crosstalk, dysarthria, and overlapping doctors/patients), and `ai4bharat/indic-conformer-600m-multilingual` remains unbenchmarked pending Hugging Face gated access (`HF_TOKEN`).

4. **Inference Latency vs. Clinical Workflow:**  
   `faster-whisper-small` on CPU (`int8`) had `RTF=3.7507` (with hallucination spikes > `120s` on `mr_006`, `mr_015`, `hien_012`), which violates practical real-time dictation latency budgets and correlates with repetition/foreign-script loops.

---

## 8. Reproducible Command & Generated Outputs

Run the full A4.3 audit pipeline offline against the verified A4.2 snapshot:

```bash
python evaluation/audit_asr_eval.py \
  --predictions evaluation/fixtures/a4_2_predictions_snapshot.jsonl \
  --annotations evaluation/fixtures/a4_3_clinical_error_annotations.json \
  --checksums evaluation/fixtures/a4_2_drive_checksums.json \
  --out-dir evaluation/reports
```

Generated artifacts:
- [a4_3_audit_metrics.json](file:///C:/Users/agraw/OneDrive/Desktop/MedScribeAI-main/MedScribeAI/evaluation/reports/a4_3_audit_metrics.json)
- [a4_3_per_language_metrics.csv](file:///C:/Users/agraw/OneDrive/Desktop/MedScribeAI-main/MedScribeAI/evaluation/reports/a4_3_per_language_metrics.csv)
- [a4_3_clinical_errors.jsonl](file:///C:/Users/agraw/OneDrive/Desktop/MedScribeAI-main/MedScribeAI/evaluation/reports/a4_3_clinical_errors.jsonl)
- [a4_3_clinical_errors.csv](file:///C:/Users/agraw/OneDrive/Desktop/MedScribeAI-main/MedScribeAI/evaluation/reports/a4_3_clinical_errors.csv)

---

## 9. Recommended Next Experiments -> Ticket A4.4 (ASR Model Comparison)

1. **Authenticate `HF_TOKEN` & Execute A4.4 Head-to-Head Model Comparison:** Benchmark `Systran/faster-whisper-small`, `faster-whisper-large-v3-turbo` (or `medium`), and `ai4bharat/indic-conformer-600m-multilingual` on Google Colab **T4 GPU** using the unified A4.3 strict + normalized + script-aware + clinical-slot evaluator (keeping `test_held_out` locked).
2. **Enforce Foreign-Script & Repetition Guardrails in Production Intake:** Flag predictions containing unexpected Unicode blocks (e.g., Sinhala/Arabic in `hi`/`mr`), repeated vowel/character loops (`ू ू ू`), or excessive decoding time for mandatory clinician manual review—never silently auto-rewrite with LLMs.
3. **Complete Independent Typed Entity Annotation (`medscribe.clinical_ner.v1`) on `hi` and `mr`:** Remove the `hi`/`mr` under-annotation bias before comparing Indic ASR models' clinical entity F1 in A4.4.
