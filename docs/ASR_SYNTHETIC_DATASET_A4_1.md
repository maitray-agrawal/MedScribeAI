# Synthetic Multilingual ASR Dataset — Ticket A4.1 (`docs/ASR_SYNTHETIC_DATASET_A4_1.md`)

> **Canonical References:** [PROJECT_BRAIN.md](../PROJECT_BRAIN.md) | [docs/ASR_BENCHMARK_A4.md](ASR_BENCHMARK_A4.md) | [CHANGES.md](../CHANGES.md)

---

## 1. Purpose & Safety Framing

This dataset provides a reproducible **synthetic** multilingual speech corpus for executing the Ticket A4 pretrained ASR benchmark ([notebooks/02a_asr_benchmark.ipynb](../notebooks/02a_asr_benchmark.ipynb)) across English, Hindi, Marathi, and Hindi-English code-switching.

- **100% Fictional Data:** Every patient, consultation ID, speaker ID, symptom, medication dosage, allergy, and family/medical history utterance is fictional. No real PHI is included.
- **Evaluation Only:** Generated audio is strictly for evaluating ASR models; it must never be used to tune models against `test_held_out` or added as clinical recommendations in the product.

---

## 2. TTS Engine Evaluation & Licences

| Engine | Model / Package ID | License | `en` | `hi` | `mr` | `hi-en` | Selection & Caveats |
|---|---|---|---|---|---|---|---|
| **Indic Parler-TTS (Selected Primary)** | `ai4bharat/indic-parler-tts` | **Apache-2.0** | Yes | Yes | Yes | Experimental (mixed-script/prompt) | Open-weight, multi-speaker via prompt descriptions, deterministic seed (`20260401 + idx`). |
| **Meta MMS-TTS (Monolingual Fallback)** | `facebook/mms-tts-{eng,hin,mar}` | **CC-BY-NC-4.0** | Yes | Yes | Yes | **Unsupported** | Non-commercial only; fixed single voice per checkpoint; `hi-en` explicitly marked `unavailable`. |
| **edge-tts (Not Primary)** | `edge-tts` | LGPL-3.0 (wrapper) / Microsoft online service terms | Yes | Yes | Yes | Yes | Cloud endpoint without pinned model weights; subject to Microsoft consumer ToS. |

---

## 3. Language Coverage, Speakers & Split Statistics

Corpus defined in [evaluation/synthetic_asr_dataset.py](../evaluation/synthetic_asr_dataset.py) (**96 total fictional utterances**):

| Language | Code | `dev` Utterances | `dev` Speakers | `dev` Consultations | `test_held_out` Utterances | `test_held_out` Speakers | `test_held_out` Consultations | Total Utterances |
|---|---|---|---|---|---|---|---|---|
| **English** | `en` | 8 | 2 (`spk_dev_en_1..2`) | 4 | 16 | 4 (`spk_eval_en_1..4`) | 8 | **24** |
| **Hindi** | `hi` | 8 | 2 (`spk_dev_hi_1..2`) | 4 | 16 | 4 (`spk_eval_hi_1..4`) | 8 | **24** |
| **Marathi** | `mr` | 8 | 2 (`spk_dev_mr_1..2`) | 4 | 16 | 4 (`spk_eval_mr_1..4`) | 8 | **24** |
| **Hindi-English** | `hi-en` | 8 | 2 (`spk_dev_hien_1..2`) | 4 | 16 | 4 (`spk_eval_hien_1..4`) | 8 | **24** |
| **Total** | — | **32** | **8** | **16** | **64** | **16** | **32** | **96** |

**Leakage Guarantees (Verified by `pytest`):**
- Disjoint `speaker_id` sets across `dev` and `test_held_out` (0 overlap).
- Disjoint `consultation_id` sets across `dev` and `test_held_out` (0 overlap).
- Zero duplicate normalized `reference_text` across all 96 utterances.
- Post-synthesis `audio_sha256` verification in Colab confirms zero duplicate audio files across splits.

---

## 4. Controlled Clinical Evaluation Content

Each language split includes controlled pairs and clinical structures annotated with `medical_entities` and `negated_terms` compatible with [evaluation/asr_benchmark_eval.py](../evaluation/asr_benchmark_eval.py):
- `"No fever"` vs. `"fever"` (including Hindi `"बुखार नहीं है"` and Marathi `"ताप नाही"`)
- `"Denies chest pain"` vs. `"chest pain"` (including Hindi `"सीने में दर्द नहीं है"` and Marathi `"छातीत दुखत नाही"`)
- Dosage contrasts (`500mg` vs. `650mg`, `500mg` vs. `1000mg`, `5mg` vs. `10mg`, `250mg` vs. `500mg`)
- Frequency & duration contrasts (`twice daily for five days`, `three times daily for three days`, `once daily`, `every 8 hours for 7 days`)
- Allergy statements (`penicillin allergy`, `sulfa drug allergy`, `NKDA` / `"कोणत्याही औषधाची अॅलर्जी नाही"`)
- Vital measurements (`BP 148/92 mmHg`, `94 bpm`, `SpO2 98%`, `38.9 C`)
- Medical history & family history across English, Hindi, Marathi, and Hinglish

---

## 5. Reproduction Instructions (Google Colab -> Google Drive)

1. Open [notebooks/02b_synthetic_asr_dataset.ipynb](../notebooks/02b_synthetic_asr_dataset.ipynb) in Google Colab (T4 GPU recommended for `ai4bharat/indic-parler-tts`).
2. Configure `MEDSCRIBE_DRIVE_ROOT` / `MEDSCRIBE_AUDIO_DIR` (defaults to `/content/drive/MyDrive/MedScribeAI_Evaluation/datasets` in Colab).
3. Run all cells to synthesize 16 kHz mono `PCM_16` `.wav` files, verify split integrity, and write:
   - `dev_manifest.jsonl`
   - `held_out_manifest.jsonl`
   - `dataset_metadata.json` (with exact TTS Hugging Face revision SHAs and package versions)
4. Open [notebooks/02a_asr_benchmark.ipynb](../notebooks/02a_asr_benchmark.ipynb) pointing to the same `MEDSCRIBE_DRIVE_ROOT` and run all cells to evaluate `Systran/faster-whisper-small` and `ai4bharat/indic-conformer-600m-multilingual`.

*(Generated `.wav` files stay in Google Drive and are not committed to Git.)*

---

## 6. Known Limitations & Why Synthetic Benchmarks Cannot Prove Real-World Clinical Accuracy

1. **No Real Acoustic Variability:** Synthetic TTS voices lack ambient clinic noise, crosstalk, distant microphone attenuation, emotional distress, coughing, speech disfluencies, and regional accents underrepresented in TTS training.
2. **Code-Switching Pronunciation Bias:** `hi-en` audio generated by TTS may stress or transliterate English drug names differently from Indian primary-care doctors and patients.
3. **Read-Speech vs. Spontaneous Consultation:** Utterances are clean single-turn sentences rather than spontaneous multi-turn clinical dialogues.
4. **Consequence:** Good WER/CER on this synthetic corpus is only a **smoke/regression check** for pipeline wiring and negation/dosage sensitivity; **it does not establish real-world clinical ASR safety or production readiness**, which requires consented real-world clinical audio evaluation.
