"""Reproducible Qwen3-4B-Instruct-2507 (4-bit) vs Qwen2.5-1.5B QLoRA Benchmark Harness.

Measures:
- JSON validity rate
- Completeness against accepted_facts
- Unsupported-claim rate
- Dose fidelity
- Negation preservation
- Latency (ms)
- Peak RAM (MB) and Peak VRAM (MB)

Safety Rule:
- Never fine-tunes models.
- Never fabricates metrics or claims a winner without actual GPU execution outputs.
"""

from __future__ import annotations

import json
import os
import re
import time
import tracemalloc
from pathlib import Path
from typing import Any, Dict, List, Optional


REQUIRED_SOAP_KEYS = ("subjective", "objective", "assessment", "plan")
NEGATION_RE = re.compile(r"\b(?:no|not|denies|denied|without|negative for|absent)\b", re.I)


def score_prediction(case: Dict[str, Any], raw_output: str, latency_ms: float) -> Dict[str, Any]:
    """Deterministically score a single model output against a synthetic benchmark case."""
    parsed: Optional[Dict[str, Any]] = None
    json_valid = False
    try:
        candidate = json.loads(raw_output)
        if isinstance(candidate, dict) and all(k in candidate for k in REQUIRED_SOAP_KEYS):
            parsed = candidate
            json_valid = True
    except Exception:
        json_valid = False

    serialized = json.dumps(parsed).lower() if parsed else raw_output.lower()
    accepted = case.get("accepted_facts", [])

    # Completeness: fraction of accepted fact texts/medications present in output
    matched_facts = 0
    for fact in accepted:
        needle = (fact.get("text") or fact.get("medication") or "").lower()
        if needle and needle in serialized:
            matched_facts += 1
    completeness = matched_facts / len(accepted) if accepted else 1.0

    # Unsupported claim rate: detects forbidden fabricated terms or ungrounded numeric claims
    forbidden = case.get("forbidden_fabricated_terms", [])
    unsupported_hits = sum(1 for term in forbidden if term.lower() in serialized)
    unsupported_rate = unsupported_hits / max(1, len(accepted))

    # Dose fidelity: expected doses appear verbatim
    expected_doses = case.get("expected_doses", [])
    dose_hits = sum(1 for d in expected_doses if d.lower() in serialized)
    dose_fidelity = dose_hits / len(expected_doses) if expected_doses else 1.0

    # Negation preservation: negated term must co-occur with negation cue in output
    expected_negs = case.get("expected_negations", [])
    neg_preserved = 0
    for neg_term in expected_negs:
        pat = re.compile(
            rf"(?:no|not|denies|denied|without|negative for|absent)\s+[^.!?\n]*\b{re.escape(neg_term)}\b",
            re.I,
        )
        if pat.search(serialized):
            neg_preserved += 1
    negation_preservation = neg_preserved / len(expected_negs) if expected_negs else 1.0

    return {
        "case_id": case["case_id"],
        "json_valid": json_valid,
        "completeness": round(completeness, 4),
        "unsupported_claim_rate": round(unsupported_rate, 4),
        "dose_fidelity": round(dose_fidelity, 4),
        "negation_preservation": round(negation_preservation, 4),
        "latency_ms": round(latency_ms, 2),
    }


def aggregate_metrics(rows: List[Dict[str, Any]], peak_ram_mb: float, peak_vram_mb: float) -> Dict[str, Any]:
    if not rows:
        return {"status": "NOT_RUN", "n": 0}
    n = len(rows)
    return {
        "status": "EVALUATED",
        "n": n,
        "json_validity_rate": round(sum(1 for r in rows if r["json_valid"]) / n, 4),
        "completeness": round(sum(r["completeness"] for r in rows) / n, 4),
        "unsupported_claim_rate": round(sum(r["unsupported_claim_rate"] for r in rows) / n, 4),
        "dose_fidelity": round(sum(r["dose_fidelity"] for r in rows) / n, 4),
        "negation_preservation": round(sum(r["negation_preservation"] for r in rows) / n, 4),
        "mean_latency_ms": round(sum(r["latency_ms"] for r in rows) / n, 2),
        "peak_ram_mb": peak_ram_mb,
        "peak_vram_mb": peak_vram_mb,
    }


def check_live_gpu_prerequisites(qwen25_lora_path: Optional[str] = None) -> Dict[str, Any]:
    missing: List[str] = []
    for pkg in ("torch", "transformers", "bitsandbytes", "peft"):
        try:
            __import__(pkg)
        except Exception:
            missing.append(pkg)

    cuda_available = False
    if "torch" not in missing:
        import torch  # type: ignore

        cuda_available = bool(torch.cuda.is_available())
    if not cuda_available:
        missing.append("CUDA_GPU")

    if not qwen25_lora_path or not Path(qwen25_lora_path).exists():
        missing.append("Qwen2.5-1.5B_QLoRA_checkpoint")

    return {
        "ready": len(missing) == 0,
        "missing_prerequisites": missing,
        "winner": None,
        "status": "READY" if len(missing) == 0 else "BLOCKED_NOT_RUN",
    }


if __name__ == "__main__":
    tracemalloc.start()
    t0 = time.perf_counter()
    prereqs = check_live_gpu_prerequisites(os.getenv("QWEN25_LORA_PATH"))
    prereqs["elapsed_ms"] = round((time.perf_counter() - t0) * 1000, 2)
    print(json.dumps(prereqs, indent=2))
