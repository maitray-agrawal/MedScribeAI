# MedScribeAI Dataset Registry (`evaluation/DATASET_REGISTRY.md`)

> **Provenance & Safety Policy:** Synthetic datasets—whether template-generated or TTS-synthesized—are strictly labeled `"synthetic"` / `"synthetic_template"` and **NEVER** `"clinician_validated"`. Only human-spoken or dual-annotator senior-clinician-adjudicated corpora may carry clinical validation claims.

---

## Registered Datasets

| Dataset ID | Location | Size / Splits | Languages / Scripts | Provenance Tag | Overlap Check vs. A4.2 Held-Out (64) | Status |
|---|---|---|---|---|---|---|
| `medscribe.eval.a4_2` | Repo (`evaluation/fixtures/`, `evaluation/synthetic_asr_dataset.py`) + Drive (`MyDrive/MedScribeAI_Evaluation/`) | `dev`: 32, `test_held_out`: 64 (`96` 16 kHz PCM WAVs, `538.35s`, `17,234,496` bytes) | `en` (24), `hi` (24), `mr` (24), `hi-en` (24) | `synthetic` (`edge-tts==7.4.2`, frozen) | **FROZEN BENCHMARK SET** — Never use in training or tuning | **FROZEN / READ-ONLY** |
| `medscribe.multilingual.v2` | Repo builder (`evaluation/dataset_v2.py`) + NER schema (`evaluation/annotations/medscribe.clinical_ner.v1.schema.json`) | `6,000` default (`train`: 4,800, `dev`: 600, `test`: 600; 1,500 per language) | `en` (1,500), `hi` (1,500), `mr` (750 `mr-devanagari` + 750 `mr-en-mixed`), `hi-en` (750 `hi-en-romanized` + 750 `hi-en-mixed`) | `synthetic_template` (`source_type: "synthetic"`, `iaa_computed: false`) | **Verified `0` overlaps** (`frozen_a4_leakage_violations=[]`, SHA-256 normalized & raw text hashes + speaker/consultation IDs disjoint) | **VERIFIED BY PYTEST** (`test_dataset_v2.py`) |
| `medscribe.drive.free_training_pack` | Drive (`MyDrive/medscribe/data/dialogues.jsonl`, `audio_manifest.jsonl`) | Audio manifest: `1,500` rows (`train=1,198`, `dev=155`, `test=147`); `dialogues.jsonl`: `17.47 MB` | `hi`, `mr`, `hi_en`, `en` | `synthetic` (`medscribe_datagen.py` template generator) | **Verified `0` text overlaps** against `held_out_manifest.jsonl` on Colab | **INSPECTED (Overfit Caution)** |
| `medscribe.safety_regression.v1` | Repo (`evaluation/safety_regression/cases.json`, `regression_suite.py`) | `20` adversarial clinical safety test cases | `en`, `hi`, `mr`, `hi-en` | `synthetic` (engineered regression cases) | Disjoint standalone adversarial fixtures | **20/20 PASSING** |

---

## Schema & Annotation Governance

1. **Formal Annotation Schema:** `evaluation/annotations/medscribe.clinical_ner.v1.schema.json` (`medscribe.clinical_ner.v1`)
   - Validates 12 core clinical entity types (`medication`, `dosage`, `unit`, `frequency`, `duration`, `symptom`, `condition_mention`, `allergy`, `vital`, `negation`, `temporality`, `assertion_status`) with exact NFC zero-based Python character slices (`reference_text[start_char:end_char] == text`).
   - Structurally rejects any record claiming `validation_provenance = "clinician_validated"` without `>= 2` blinded annotator submissions, `senior_clinician` adjudication, and `iaa_computed = true`.
2. **Annotation Guidelines:** `evaluation/annotations/annotation_guidelines.md` defines boundary rules for Devanagari *matras*, joined dosage+unit spans (e.g., `500mg`), historical vs. current medication timelines, compound negation cues, and IAA target thresholds (`Cohen's kappa >= 0.85`).
3. **A4.2 Held-Out Freeze Rule:** Any script generating training or augmentation splits MUST call `verify_v2_leakage_and_partitions(...)` to cryptographically confirm zero text-hash, speaker-ID, consultation-ID, or sample-ID overlap with `test_held_out`.
