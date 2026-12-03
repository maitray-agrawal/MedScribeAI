"""Unit and integration tests for A4.3 ASR evaluation audit (offline, deterministic)."""

from __future__ import annotations

import sys
from pathlib import Path

EVAL_DIR = Path(__file__).resolve().parents[1]
REPO_ROOT = EVAL_DIR.parent
if str(EVAL_DIR) not in sys.path:
    sys.path.insert(0, str(EVAL_DIR))

import audit_asr_eval as audit  # noqa: E402


def test_fair_normalization_fixes_formatting_without_hiding_errors() -> None:
    assert audit.normalize_text_fair("Increase from 5mg to 10mg.") == audit.normalize_text_fair(
        "Increase from 5 mg to 10 mg"
    )
    assert audit.normalize_text_fair("Weight 68 kg") == audit.normalize_text_fair("weight 68 kilograms")
    assert audit.normalize_text_fair("50mg") == audit.normalize_text_fair("50 milligrams")
    assert audit.normalize_text_fair("for one hour") == audit.normalize_text_fair("for 1 hour")
    assert audit.normalize_text_fair("650mg") == audit.normalize_text_fair("650 मिली ग्राम")

    # Dangerous clinical errors must remain distinct after fair normalization.
    assert audit.normalize_text_fair("Metformin 1000mg") != audit.normalize_text_fair("Metformin 100 mg")
    assert audit.normalize_text_fair("148/92 mmHg") != audit.normalize_text_fair("148-92 mmHg")
    assert audit.normalize_text_fair("सात दिन") != audit.normalize_text_fair("साथ दिन")
    assert audit.normalize_text_fair("5mg") != audit.normalize_text_fair("पाज मिली ग्राम")


def test_script_aware_transliteration_and_foreign_script_detection() -> None:
    ref = "Chest pain bilkul nahi hai, bas gale mein kharash hai."
    hyp = "चेस्ट पेन बिल्कुल नहीं है, बस गले में खराश है."

    norm_hyp = audit.normalize_text_script_aware(hyp)
    assert "nahi" in norm_hyp.split()
    assert "bilkul" in norm_hyp.split()

    neg = audit.evaluate_negation_preservation(ref, hyp, ["chest pain"], sample_id="syn_eval_hien_003")
    assert neg["manifest"]["strict"]["hits"] == 0
    assert neg["manifest"]["script_aware"]["hits"] == 1
    assert neg["audited_clauses"]["script_aware_hits"] == 1

    # Unexpected Arabic and Sinhala characters are explicitly surfaced.
    assert audit.detect_script_profile("मریस को")["primary"] == "contains_unexpected_script"
    assert audit.detect_script_profile("මූ්ාවකධු")["primary"] == "contains_unexpected_script"


def test_clinical_slot_metrics_distinguish_format_from_hazard() -> None:
    # Harmless unit expansion passes dosage+unit exact match
    dosage_ok = audit.evaluate_dosage_unit_slots("Avoid Diclofenac 50mg", "Avoid declofenac 50 milligrams")
    assert dosage_ok["total"] == 1
    assert dosage_ok["normalized_hits"] == 1

    # 10x overdose/underdose fails dosage+unit exact match
    dosage_bad = audit.evaluate_dosage_unit_slots("मेटफॉर्मिन 1000mg चालू ठेवा", "Metformin baren 100 mg")
    assert dosage_bad["total"] == 1
    assert dosage_bad["normalized_hits"] == 0
    assert dosage_bad["normalized_missed"] == ["1000 mg"]

    # Vital signs catch bp slash/hyphen and bpm/bp confusion
    vit_bp = audit.evaluate_vital_sign_slots("Blood pressure 148/92 mmHg", "Blood pressure 148-92 mmHg")
    assert vit_bp["total"] == 1
    assert vit_bp["hits"] == 0

    med_bad = audit.evaluate_medication_slots("Continue Metformin 1000mg", "Continue met from in 1000mg")
    assert med_bad["total"] == 1
    assert med_bad["normalized_hits"] == 0


def test_entity_prf_computation() -> None:
    prf = audit.evaluate_entity_prf(
        "Continue met from in 1000mg twice daily after breakfast",
        ["metformin", "1000mg", "twice daily"],
        mode="normalized",
    )
    assert prf["tp"] == 2  # 1000 mg + twice daily
    assert prf["fn"] == 1  # metformin missed
    assert prf["fp"] == 0


def test_full_a4_3_audit_and_all_64_annotations() -> None:
    preds_path = REPO_ROOT / "evaluation" / "fixtures" / "a4_2_predictions_snapshot.jsonl"
    ann_path = REPO_ROOT / "evaluation" / "fixtures" / "a4_3_clinical_error_annotations.json"
    chk_path = REPO_ROOT / "evaluation" / "fixtures" / "a4_2_drive_checksums.json"

    res = audit.run_full_audit(preds_path, ann_path, chk_path)

    # Exact preservation of A4.2 strict baseline numbers
    strict_ov = res["strict_a4_2_recomputed"]["overall"]
    assert strict_ov["evaluated_count"] == 64
    assert strict_ov["medical_entity_counts"] == {"errors": 62, "total": 99}
    assert strict_ov["negation_counts"] == {"errors": 9, "total": 18}

    # Verify normalization strictly improves (reduces or preserves) overall WER
    norm_ov = res["overall_pooled"]["text_metrics"]["normalized"]
    strict_tm = res["overall_pooled"]["text_metrics"]["strict"]
    script_ov = res["overall_pooled"]["text_metrics"]["script_aware"]
    assert norm_ov["wer"] < strict_tm["wer"]
    assert script_ov["wer"] < norm_ov["wer"]

    # Every one of the 64 held-out samples is verified in clinical error audit
    verif = res["clinical_error_audit"]["verification"]
    assert verif["is_valid"] is True
    assert verif["covered_sample_count"] == 64
    assert verif["missing_sample_ids"] == []
    assert verif["span_mismatches"] == []

    macro = res["macro_average_4_languages"]
    assert macro["normalized_wer"] is not None
    assert macro["script_aware_wer"] is not None
