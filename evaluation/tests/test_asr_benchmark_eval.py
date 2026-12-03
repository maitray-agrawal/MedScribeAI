"""Unit tests for Ticket A4 ASR evaluation helpers."""

from __future__ import annotations

import sys
from pathlib import Path

EVAL_DIR = Path(__file__).resolve().parents[1]
if str(EVAL_DIR) not in sys.path:
    sys.path.insert(0, str(EVAL_DIR))

import asr_benchmark_eval as ev  # noqa: E402


def test_normalize_preserves_devanagari_and_clinical_numbers():
    raw = "BP 158/96 mmHg, मरीज को बुखार नहीं है!"
    norm = ev.normalize_text(raw)
    assert "158/96" in norm
    assert "मरीज" in norm
    assert "नहीं" in norm


def test_wer_and_cer_exact_and_errors():
    wer, edits, ref_words = ev.compute_wer("Take Amoxicillin 500mg", "Take Amoxicillin 500mg")
    assert wer == 0.0
    assert edits == 0
    assert ref_words == 3

    wer2, edits2, ref_words2 = ev.compute_wer("Take Paracetamol 500mg", "Take Paracetamol 50mg")
    assert edits2 == 1
    assert ref_words2 == 3
    assert abs((wer2 or 0.0) - (1 / 3)) < 1e-6

    cer, c_edits, c_len = ev.compute_cer("abc", "axc")
    assert c_edits == 1
    assert c_len == 3
    assert abs((cer or 0.0) - (1 / 3)) < 1e-6


def test_medical_entity_error_rate_catches_dosage_and_drug_corruption():
    ref = "Prescribe Amoxicillin 500mg twice daily for 7 days; patient has penicillin allergy."
    hyp = "Prescribe Azithromycin 250mg twice daily for 7 days; patient has allergy."
    rate, errs, total, missed = ev.compute_medical_entity_error_rate(ref, hyp)
    assert total > 0
    assert errs >= 3  # amoxicillin, 500mg, penicillin missed
    assert "amoxicillin" in missed
    assert "500mg" in missed
    assert "penicillin" in missed
    assert rate == errs / total


def test_negation_error_rate_english_hindi_marathi_hinglish():
    # Dropped English negation
    rate_en, errs_en, tot_en, missed_en = ev.compute_negation_error_rate(
        "Patient denies chest pain", "Patient has chest pain"
    )
    assert tot_en == 1
    assert errs_en == 1
    assert rate_en == 1.0
    assert len(missed_en) == 1

    # Preserved Hinglish negation
    rate_hi, errs_hi, tot_hi, _ = ev.compute_negation_error_rate(
        "Doctor, bukhar nahi hai", "Doctor, bukhar nahi hai", annotated_negated_terms=["bukhar"]
    )
    assert tot_hi == 1
    assert errs_hi == 0
    assert rate_hi == 0.0

    # Dropped Marathi negation
    rate_mr, errs_mr, tot_mr, _ = ev.compute_negation_error_rate(
        "रुग्णाला ताप नाही आहे", "रुग्णाला ताप आहे", annotated_negated_terms=["ताप"]
    )
    assert tot_mr == 1
    assert errs_mr == 1
    assert rate_mr == 1.0


def test_manifest_validation_enforces_split_consent_and_leakage():
    fixture_path = EVAL_DIR / "fixtures" / "synthetic_manifest_sample.jsonl"
    records = ev.load_jsonl(fixture_path)
    res_clean = ev.validate_held_out_manifest(records)
    assert res_clean.is_valid_for_benchmark is True
    assert res_clean.language_counts == {"en": 1, "hi": 1, "mr": 1, "hi-en": 1}

    # Speaker leakage from dev split must be flagged
    dev_records = [{"speaker_id": "spk_syn_02", "consultation_id": "cons_other"}]
    res_leak = ev.validate_held_out_manifest(records, dev_records=dev_records)
    assert res_leak.is_valid_for_benchmark is False
    assert any("spk_syn_02" in msg for msg in res_leak.leakage_violations)

    # Non-held-out split & missing consent must be excluded
    bad_records = [
        {**records[0], "sample_id": "bad_split", "split": "train"},
        {**records[1], "sample_id": "bad_consent", "consent_or_synthetic": "unknown"},
    ]
    res_bad = ev.validate_held_out_manifest(bad_records)
    assert len(res_bad.eligible_records) == 0
    assert len(res_bad.excluded_records) == 2


def test_aggregate_model_results_handles_per_language_and_skips():
    records = ev.load_jsonl(EVAL_DIR / "fixtures" / "synthetic_manifest_sample.jsonl")
    rows = [
        ev.evaluate_prediction_row(records[0], records[0]["reference_text"], inference_seconds=0.5, audio_duration_seconds=2.0),
        ev.evaluate_prediction_row(records[1], "मरीज को बुखार है।", inference_seconds=0.8, audio_duration_seconds=2.0),
        {"sample_id": records[2]["sample_id"], "language": "mr", "status": "skipped", "reason": "Audio file missing"},
    ]
    summary = ev.aggregate_model_results(rows)
    assert summary["overall"]["evaluated_count"] == 2
    assert summary["overall"]["real_time_factor"] == round(1.3 / 4.0, 4)
    assert summary["per_language"]["en"]["wer"] == 0.0
    assert summary["per_language"]["hi"]["negation_error_rate"] == 1.0
    assert summary["per_language"]["mr"]["evaluated_count"] == 0
    assert summary["skipped_or_failed_count"] == 1
