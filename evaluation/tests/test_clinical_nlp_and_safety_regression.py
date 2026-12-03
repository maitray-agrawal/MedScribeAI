"""Tests for ClinicalIE, 3-way Verifier, Grounded SOAP, and 20-case Safety Regression Suite."""

from __future__ import annotations

import sys
from pathlib import Path

WORKTREE_ROOT = Path(__file__).resolve().parents[2]
if str(WORKTREE_ROOT) not in sys.path:
    sys.path.insert(0, str(WORKTREE_ROOT))

from evaluation.nlp.clinical_ie_adapter import RuleBasedClinicalIEAdapter  # noqa: E402
from evaluation.nlp.faithfulness_verifier import RuleBasedFaithfulnessVerifier  # noqa: E402
from evaluation.nlp.soap_generator_adapter import (  # noqa: E402
    GroundedSOAPValidator,
    RuleBasedSOAPGeneratorAdapter,
    run_soap_benchmark_harness,
)
from evaluation.safety_regression.regression_suite import run_regression_suite  # noqa: E402


def test_clinical_ie_preserves_offsets_negation_and_temporality() -> None:
    ie = RuleBasedClinicalIEAdapter()
    tx = "Past history of malaria two years ago; denies chest pain; prescribed Metformin 1000mg twice daily."
    res = ie.extract(tx)
    assert res.auto_converted_to_diagnosis is False
    assert res.auto_converted_to_prescription is False
    for m in res.mentions:
        assert tx[m.start_char : m.end_char] == m.text
    hist = [m for m in res.mentions if m.normalized_value == "malaria"]
    assert hist and hist[0].temporality == "historical"
    cp = [m for m in res.mentions if m.normalized_value == "chest pain"]
    assert cp and cp[0].assertion_status == "absent"


def test_faithfulness_verifier_three_way_semantics() -> None:
    v = RuleBasedFaithfulnessVerifier()
    # Missing evidence -> NOT_ESTABLISHED (never CONTRADICTED)
    rep = v.verify(["Patient has Stage 3 kidney disease."], "Patient reports mild cough since yesterday.")
    assert rep.results[0].label == "NOT_ESTABLISHED"
    assert rep.results[0].manual_review_required is True

    # Negation flip -> CONTRADICTED
    rep2 = v.verify(["Patient reports chest pain."], "She denies chest pain today.")
    assert rep2.results[0].label == "CONTRADICTED"
    assert rep2.results[0].manual_review_required is True


def test_grounded_soap_validator_rejects_fabricated_status_and_schedules() -> None:
    gen = RuleBasedSOAPGeneratorAdapter()
    val = GroundedSOAPValidator()
    tx = "Prescribe Paracetamol 650mg for fever."
    draft = gen.generate(RuleBasedClinicalIEAdapter().extract(tx), tx)
    assert draft["status"] == "ai_draft"
    assert draft["manual_review_required"] is True
    assert val.validate(draft, tx).is_valid is True

    # Mutate status illegally to 'approved' -> validator must reject
    bad = dict(draft, status="approved")
    assert val.validate(bad, tx).is_valid is False

    # Benchmark comparison runs cleanly and reports blocked GPU/API models honestly
    bench = run_soap_benchmark_harness([{"transcript": tx, "expected_meds": ["paracetamol"], "expected_dosages": ["650 mg"], "expected_negations": []}])
    by_id = {r.model_id: r for r in bench.results}
    assert by_id["rule-based-grounded-soap-generator"].status == "EVALUATED"
    assert by_id["gemini-3.6-flash"].status == "BLOCKED"


def test_all_20_clinical_safety_regression_cases_pass() -> None:
    summary = run_regression_suite()
    assert summary["total_cases"] == 20
    assert summary["all_passed"] is True, f"Failed regression cases: {[r for r in summary['results'] if not r['passed']]}"
