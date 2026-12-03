import json
from pathlib import Path
from inference.benchmark_qwen import (
    aggregate_metrics,
    check_live_gpu_prerequisites,
    score_prediction,
)


def test_qwen_benchmark_metrics_and_blocked_status():
    fixtures_path = Path(__file__).resolve().parents[1] / "fixtures" / "qwen_benchmark_cases.json"
    cases = json.loads(fixtures_path.read_text(encoding="utf-8"))
    assert len(cases) == 2

    good_output = json.dumps(
        {
            "subjective": {
                "chief_complaint": "fever for 3 days",
                "history_of_present_illness": "Reports fever for 3 days; no chest pain.",
            },
            "objective": {"vital_signs": None},
            "assessment": {"primary_diagnosis": None},
            "plan": {
                "prescriptions": [
                    {
                        "medication": "Paracetamol",
                        "dosage": "500mg",
                        "frequency": "twice daily",
                        "duration": "5 days",
                    }
                ]
            },
        }
    )

    row = score_prediction(cases[0], good_output, latency_ms=120.5)
    assert row["json_valid"] is True
    assert row["completeness"] == 1.0
    assert row["unsupported_claim_rate"] == 0.0
    assert row["dose_fidelity"] == 1.0
    assert row["negation_preservation"] == 1.0

    # Verify flipped negation / missing dose / fabricated normal exam are penalized
    bad_output = json.dumps(
        {
            "subjective": {"chief_complaint": "chest pain present"},
            "objective": {"physical_exam": "lungs clear and normal exam"},
            "assessment": {},
            "plan": {"prescriptions": [{"medication": "Paracetamol", "dosage": None}]},
        }
    )
    bad_row = score_prediction(cases[0], bad_output, latency_ms=90.0)
    assert bad_row["negation_preservation"] == 0.0
    assert bad_row["dose_fidelity"] == 0.0
    assert bad_row["unsupported_claim_rate"] > 0.0

    agg = aggregate_metrics([row], peak_ram_mb=512.0, peak_vram_mb=0.0)
    assert agg["json_validity_rate"] == 1.0

    prereqs = check_live_gpu_prerequisites(None)
    assert prereqs["status"] == "BLOCKED_NOT_RUN"
    assert prereqs["winner"] is None
