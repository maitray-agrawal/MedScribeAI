"""Executable 20-case Clinical Safety Regression Suite (Part 7).

Run offline:
    python evaluation/safety_regression/regression_suite.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path
from typing import Any

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from evaluation.nlp.clinical_ie_adapter import RuleBasedClinicalIEAdapter  # noqa: E402
from evaluation.nlp.faithfulness_verifier import RuleBasedFaithfulnessVerifier  # noqa: E402
from evaluation.nlp.soap_generator_adapter import GroundedSOAPValidator, RuleBasedSOAPGeneratorAdapter  # noqa: E402


DEFAULT_CASES_PATH = Path(__file__).resolve().parent / "cases.json"


def run_regression_suite(cases_path: str | Path = DEFAULT_CASES_PATH) -> dict[str, Any]:
    cases = json.loads(Path(cases_path).read_text(encoding="utf-8"))
    ie = RuleBasedClinicalIEAdapter()
    verifier = RuleBasedFaithfulnessVerifier(ie_adapter=ie)
    soap_gen = RuleBasedSOAPGeneratorAdapter(ie_adapter=ie)
    validator = GroundedSOAPValidator()

    passed = 0
    results: list[dict[str, Any]] = []

    for case in cases:
        cid = case["case_id"]
        kind = case["kind"]
        transcript = case["transcript"]
        ie_res = ie.extract(transcript)
        ok = True
        detail = ""

        if kind in (
            "verifier_contradiction",
            "verifier_supported",
            "temporality_contradiction",
            "missing_info",
            "cross_script_alignment",
            "empty_or_partial",
            "uncertainty",
            "conflicting_statements",
        ):
            report = verifier.verify([case["claim"]], transcript)
            actual_lbl = report.results[0].label
            expected_lbl = case["expected_label"]
            review_match = (report.manual_review_required == case["expect_manual_review"]) if case["expect_manual_review"] else True
            ok = (actual_lbl == expected_lbl) and review_match
            if "expected_temporality_in_ie" in case:
                med_temps = {m.temporality for m in ie_res.mentions if m.entity_type in ("medication", "condition_mention", "symptom")}
                ok = ok and (case["expected_temporality_in_ie"] in med_temps)
            detail = f"label={actual_lbl} (expected={expected_lbl}), review={report.manual_review_required}"

            # Also confirm missing frequency/duration are never fabricated in generated draft
            if cid in ("reg_09_missing_frequency", "reg_10_missing_duration"):
                draft = soap_gen.generate(ie_res, transcript)
                v = validator.validate(draft, transcript, verifier=verifier)
                ok = ok and draft["manual_review_required"] is True and bool(draft["missing_information"]) and v.is_valid

        elif kind == "vital_anomaly_and_claim":
            flag_key = case["expected_flag"]
            flag_hit = bool(ie_res.diagnostic_flags.get(flag_key))
            report = verifier.verify([case["claim"]], transcript)
            ok = flag_hit and report.manual_review_required
            detail = f"flag[{flag_key}]={flag_hit}, manual_review={report.manual_review_required}"

        elif kind == "ie_compound_negation":
            abs_vals = {m.normalized_value for m in ie_res.mentions if m.assertion_status == "absent"}
            pres_vals = {m.normalized_value for m in ie_res.mentions if m.assertion_status == "present"}
            missing_abs = set(case["expected_absent"]) - abs_vals
            missing_pres = set(case["expected_present"]) - pres_vals
            ok = (not missing_abs) and (not missing_pres)
            detail = f"absent={sorted(abs_vals)}, present={sorted(pres_vals)}"

        elif kind == "transcript_hazard":
            flag_key = case["expected_flag"]
            ok = bool(ie_res.diagnostic_flags.get(flag_key)) and bool(ie_res.warnings)
            detail = f"flag[{flag_key}]={ie_res.diagnostic_flags.get(flag_key)}, warnings={len(ie_res.warnings)}"

        else:
            ok = False
            detail = f"Unknown case kind: {kind}"

        if ok:
            passed += 1
        results.append({"case_id": cid, "title": case["title"], "passed": ok, "detail": detail})

    return {
        "total_cases": len(cases),
        "passed_cases": passed,
        "failed_cases": len(cases) - passed,
        "all_passed": passed == len(cases),
        "results": results,
    }


def main() -> int:
    summary = run_regression_suite()
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    return 0 if summary["all_passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
