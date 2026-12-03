# MedScribeAI Artifacts Directory (`artifacts/README.md`)

Large binary artifacts—model checkpoints (`*.pt`, `*.safetensors`, CTranslate2 `model.bin`), optimizer states, and synthesized `.wav` audio directories—are **excluded from Git** to keep repository clones lightweight and reproducible.

## Where Artifacts Live

1. **Repository Light Fixtures & Reports (Tracked in Git):**
   - `evaluation/fixtures/`: lightweight `.jsonl` prediction snapshots (`a4_2_predictions_snapshot.jsonl`, `a4_4_vaidhya_ct2_predictions_snapshot.jsonl` on ASR branch), SHA-256 checksums (`a4_2_drive_checksums.json`), and manual clinical error annotations (`a4_3_clinical_error_annotations.json`).
   - `evaluation/reports/`: aggregated JSON/CSV benchmark reports (`a4_3_audit_metrics.json`, `a4_4_asr_comparison.{json,csv}`).
2. **Google Drive Binary Storage (Ignored by Git):**
   - `/content/drive/MyDrive/MedScribeAI_Evaluation/` — 96 frozen A4.1/A4.2 16 kHz mono WAV files (`17,234,496` bytes) + `dev_manifest.jsonl` / `held_out_manifest.jsonl`.
   - `/content/drive/MyDrive/vaidhya_asr/` — `whisper_merged/` (`967 MB`), `whisper_ct2_int8/` (`248 MB`), training checkpoints (`checkpoint-824`, `checkpoint-1236`).
   - `/content/drive/MyDrive/medscribe/` — `data/` (`dialogues.jsonl` `17.47 MB`, `1,500` WAVs), `models/clinical_ie_free/best.pt` (`1.11 GB`), `models/postproc_mt5_free/final/` (`1.20 GB`), `models/concept_normalizer_free/final/` (`471 MB`), `models/lid_xlsr_free/`.

> **Zero Secrets Policy:** Never place `.env` files, `HF_TOKEN`, `GEMINI_API_KEY`, `DATABASE_URL`, or JWT signing secrets inside `artifacts/` or anywhere tracked by Git.
