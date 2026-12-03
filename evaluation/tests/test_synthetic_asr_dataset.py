"""Tests for Ticket A4.1 synthetic multilingual ASR dataset & A4 compatibility."""

from __future__ import annotations

import sys
from pathlib import Path

EVAL_DIR = Path(__file__).resolve().parents[1]
if str(EVAL_DIR) not in sys.path:
    sys.path.insert(0, str(EVAL_DIR))

import asr_benchmark_eval as ev  # noqa: E402
import synthetic_asr_dataset as ds  # noqa: E402


def test_dataset_builds_96_unique_rows_with_clean_speaker_and_consultation_splits():
    dev_rows, eval_rows = ds.build_synthetic_dataset("indic_parler_tts")
    integrity = ds.verify_split_integrity(dev_rows, eval_rows)

    assert integrity["dev_count"] == 32
    assert integrity["dev_language_counts"] == {"en": 8, "hi": 8, "mr": 8, "hi-en": 8}
    assert integrity["eval_eligible_count"] == 64
    assert integrity["eval_language_counts"] == {"en": 16, "hi": 16, "mr": 16, "hi-en": 16}
    assert integrity["eval_excluded_count"] == 0
    assert integrity["leakage_violations"] == []
    assert integrity["duplicate_reference_texts"] == 0
    assert integrity["is_clean"] is True


def test_manifest_schema_missing_fields_invalid_lang_and_duplicate_ids():
    _, eval_rows = ds.build_synthetic_dataset()
    bad_missing = dict(eval_rows[0])
    del bad_missing["license"]

    bad_lang = dict(eval_rows[1])
    bad_lang["sample_id"] = "bad_lang_001"
    bad_lang["language"] = "fr"

    dup_id = dict(eval_rows[2])
    dup_id["sample_id"] = eval_rows[3]["sample_id"]

    res = ev.validate_held_out_manifest([bad_missing, bad_lang, eval_rows[3], dup_id])
    assert len(res.eligible_records) == 1
    reasons = [e["reason"] for e in res.excluded_records]
    assert any("Missing required fields" in r for r in reasons)
    assert any("Unsupported language" in r for r in reasons)
    assert any("Duplicate sample_id" in r for r in reasons)


def test_speaker_consultation_transcript_and_audio_hash_leakage_detected():
    dev_rows, eval_rows = ds.build_synthetic_dataset()

    # Speaker leakage
    leaked_spk = dict(eval_rows[0])
    leaked_spk["speaker_id"] = dev_rows[0]["speaker_id"]
    res_spk = ev.validate_held_out_manifest([leaked_spk], dev_records=dev_rows)
    assert res_spk.is_valid_for_benchmark is False
    assert any("Speaker leakage" in v for v in res_spk.leakage_violations)

    # Consultation leakage
    leaked_cons = dict(eval_rows[0])
    leaked_cons["consultation_id"] = dev_rows[0]["consultation_id"]
    res_cons = ev.validate_held_out_manifest([leaked_cons], dev_records=dev_rows)
    assert res_cons.is_valid_for_benchmark is False
    assert any("Consultation leakage" in v for v in res_cons.leakage_violations)

    # Reference transcript duplication leakage
    leaked_txt = dict(eval_rows[0])
    leaked_txt["reference_text"] = dev_rows[0]["reference_text"]
    res_txt = ev.validate_held_out_manifest([leaked_txt], dev_records=dev_rows)
    assert res_txt.is_valid_for_benchmark is False
    assert any("Transcript leakage" in v for v in res_txt.leakage_violations)

    # Audio sha256 leakage
    dev_with_hash = [{**dev_rows[0], "audio_sha256": "abc123"}]
    leaked_audio = {**eval_rows[0], "audio_sha256": "abc123"}
    res_aud = ev.validate_held_out_manifest([leaked_audio], dev_records=dev_with_hash)
    assert res_aud.is_valid_for_benchmark is False
    assert any("Audio leakage" in v for v in res_aud.leakage_violations)


def test_audio_metadata_validation_and_missing_audio_path_detection(tmp_path: Path):
    dev_rows, eval_rows = ds.build_synthetic_dataset()
    bad_sr = {**eval_rows[0], "sample_rate": 8000, "audio_duration_seconds": 2.5}
    bad_dur = {**eval_rows[1], "sample_rate": 16000, "audio_duration_seconds": 0.0}
    good = {**eval_rows[2], "sample_rate": 16000, "audio_duration_seconds": 2.5}

    res = ev.validate_held_out_manifest([bad_sr, bad_dur, good], dev_records=dev_rows)
    assert len(res.eligible_records) == 1
    assert res.eligible_records[0]["sample_id"] == good["sample_id"]
    reasons = [e["reason"] for e in res.excluded_records]
    assert any("sample_rate=16000" in r for r in reasons)
    assert any("positive audio_duration_seconds" in r for r in reasons)

    # Verify missing audio files on disk are detected cleanly
    dev_path, eval_path = ds.write_manifests(tmp_path, dev_rows, eval_rows)
    assert dev_path.exists() and eval_path.exists()
    loaded_eval = ev.load_jsonl(eval_path)
    missing_on_disk = [r for r in loaded_eval if not (tmp_path / r["audio_path"]).exists()]
    assert len(missing_on_disk) == 64


def test_unsupported_model_and_tts_language_combinations_are_explicit():
    assert ev.is_language_supported_by_model("faster_whisper_small", "en") == (True, None)
    assert ev.is_language_supported_by_model("faster_whisper_small", "hi-en") == (True, None)

    ok_mr, reason_mr = ev.is_language_supported_by_model("indic_conformer", "mr")
    assert ok_mr is True and reason_mr is None

    ok_en, reason_en = ev.is_language_supported_by_model("indic_conformer", "en")
    assert ok_en is False
    assert reason_en is not None and "indic_conformer" in reason_en

    # Monolingual MMS-TTS must explicitly mark hi-en unsupported rather than substituting
    _, eval_mms = ds.build_synthetic_dataset("mms_tts")
    hien_rows = [r for r in eval_mms if r["language"] == "hi-en"]
    assert all(r["tts_supported"] is False for r in hien_rows)


def test_all_96_corpus_rows_are_self_consistent_with_a4_evaluator():
    dev_rows, eval_rows = ds.build_synthetic_dataset("indic_parler_tts")
    all_rows = dev_rows + eval_rows

    # Verify controlled clinical content coverage
    all_text = " ".join(r["reference_text"] for r in all_rows).lower()
    for required_phrase in ("no fever", "denies chest pain", "penicillin", "500mg", "650mg", "family history"):
        assert required_phrase in all_text

    # Verify exact-match evaluation yields 0.0 WER/CER and 0.0 entity/negation error rates
    eval_results = []
    for row in all_rows:
        res = ev.evaluate_prediction_row(row, row["reference_text"], inference_seconds=0.5, audio_duration_seconds=2.0)
        assert res["wer"] == 0.0, f"Non-zero WER on exact match for {row['sample_id']}"
        assert res["cer"] == 0.0, f"Non-zero CER on exact match for {row['sample_id']}"
        if res["entity_total"] > 0:
            assert res["medical_entity_error_rate"] == 0.0, f"Missed entity on exact match for {row['sample_id']}: {res['missed_entities']}"
        if res["negation_total"] > 0:
            assert res["negation_error_rate"] == 0.0, f"Missed negation on exact match for {row['sample_id']}: {res['missed_negations']}"
        eval_results.append(res)

    summary = ev.aggregate_model_results(eval_results)
    assert summary["overall"]["evaluated_count"] == 96
    assert summary["overall"]["wer"] == 0.0
    assert summary["overall"]["negation_counts"]["total"] >= 16
    assert summary["overall"]["medical_entity_counts"]["total"] >= 40
