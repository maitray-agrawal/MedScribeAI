import os
from pathlib import Path
from inference.pipeline import (
    extract_clinical_entities,
    measure_memory_mb,
    normalize_candidates,
    verify_soap_faithfulness,
)


def test_inference_has_zero_db_credentials():
    inference_dir = Path(__file__).resolve().parents[1]
    for py_file in inference_dir.glob("*.py"):
        text = py_file.read_text(encoding="utf-8")
        assert "DATABASE_URL" not in text
        assert "psycopg" not in text
        assert "asyncpg" not in text


def test_missing_evidence_is_neutral_unknown_not_contradiction():
    transcript = "Patient reports mild cough for 2 days."
    soap_note = {
        "subjective": {
            "chief_complaint": "Mild cough",
            "history_of_present_illness": "Cough for 2 days. Unmentioned prior surgery in 2010.",
        },
        "objective": {
            "vital_signs": "BP 120/80 mmHg",
            "physical_exam": "Not performed/documented",
            "labs_and_imaging": "None reviewed",
        },
        "assessment": {"primary_diagnosis": "Acute bronchitis"},
        "plan": {"prescriptions": []},
    }
    res = verify_soap_faithfulness(transcript, soap_note)
    by_path = {item["claimPath"]: item for item in res["items"]}

    assert by_path["subjective.chief_complaint"]["status"] == "supported"
    # Missing evidence for vitals / diagnosis must be 'unknown', never 'contradicted'
    assert by_path["objective.vital_signs"]["status"] == "unknown"
    assert by_path["assessment.primary_diagnosis"]["status"] == "unknown"


def test_contradiction_detected_on_negation_flip_or_dosage_mismatch():
    transcript = "Patient denies fever. Prescribed Paracetamol 500mg twice daily."
    soap_note = {
        "subjective": {
            "chief_complaint": "Fever present",
            "history_of_present_illness": "Patient has fever.",
        },
        "objective": {
            "vital_signs": "Not documented",
            "physical_exam": "Not documented",
            "labs_and_imaging": "None reviewed",
        },
        "assessment": {"primary_diagnosis": "Viral syndrome"},
        "plan": {
            "prescriptions": [
                {"medication": "Paracetamol", "dosage": "1000mg", "frequency": "twice daily"}
            ]
        },
    }
    res = verify_soap_faithfulness(transcript, soap_note)
    by_path = {item["claimPath"]: item for item in res["items"]}

    assert by_path["subjective.history_of_present_illness"]["status"] == "contradicted"
    assert by_path["plan.prescriptions[0]"]["status"] == "contradicted"


def test_candidate_normalization_only():
    entities = extract_clinical_entities("BP 130/85 mmHg. Patient denies chest pain.")
    assert len(entities) == 2
    candidates = normalize_candidates(entities)
    assert all(c["isCandidateOnly"] is True for c in candidates)
    mem = measure_memory_mb()
    assert "traced_current_mb" in mem
