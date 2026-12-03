"""Stateless clinical inference helpers for MedScribeAI.

Strict architecture boundary:
- ZERO database credentials, ZERO SQL clients, ZERO persistent PHI storage.
- Never logs transcripts, audio, patient info, or credentials.
- Missing evidence is always neutral ('unknown'), NEVER 'contradicted'.
"""

from __future__ import annotations

import os
import re
import time
import tracemalloc
from dataclasses import dataclass
from typing import Any, Dict, List, Optional, Tuple


PLACEHOLDER_PATTERNS = [
    re.compile(r"^not documented", re.I),
    re.compile(r"^not performed", re.I),
    re.compile(r"^none reviewed", re.I),
    re.compile(r"^unspecified", re.I),
    re.compile(r"^nkda$", re.I),
]

NEGATION_RE = re.compile(r"\b(no|not|denies|denied|without|negative for|absent)\b", re.I)
DOSAGE_RE = re.compile(r"\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|ml|iu|units|%)\b", re.I)
VITAL_RE = re.compile(
    r"\b(?:BP|blood pressure|temp(?:erature)?|HR|pulse|SpO2|RR)\s*[:=]?\s*[0-9]+(?:/[0-9]+)?(?:\.[0-9]+)?\s*(?:mmHg|°?[CF]|bpm|%)?",
    re.I,
)


def measure_memory_mb() -> Dict[str, float]:
    """Measure process RSS memory (if psutil installed) and Python traced heap."""
    rss_mb = 0.0
    try:
        import psutil  # type: ignore

        rss_mb = round(psutil.Process(os.getpid()).memory_info().rss / (1024 * 1024), 2)
    except Exception:
        rss_mb = 0.0

    current_bytes = 0
    peak_bytes = 0
    if tracemalloc.is_tracing():
        current_bytes, peak_bytes = tracemalloc.get_traced_memory()
    return {
        "rss_mb": rss_mb,
        "traced_current_mb": round(current_bytes / (1024 * 1024), 3),
        "traced_peak_mb": round(peak_bytes / (1024 * 1024), 3),
    }


def is_placeholder(text: str) -> bool:
    stripped = text.strip()
    if not stripped:
        return True
    return any(p.search(stripped) for p in PLACEHOLDER_PATTERNS)


def _norm_tokens(text: str) -> List[str]:
    stop = {"patient", "reports", "states", "with", "without", "for", "and", "the", "has", "have", "had"}
    cleaned = re.sub(r"[^a-z0-9\s./-]", " ", text.lower())
    return [t for t in cleaned.split() if len(t) >= 3 and t not in stop]


def find_best_transcript_quote(
    transcript: str, claim_text: str
) -> Tuple[Optional[str], Optional[int], Optional[int]]:
    lower_t = transcript.lower()
    norm_claim = re.sub(r"\s+", " ", claim_text.lower()).strip()
    if not norm_claim:
        return None, None, None

    idx = lower_t.find(norm_claim)
    if idx != -1:
        return transcript[idx : idx + len(norm_claim)], idx, idx + len(norm_claim)

    tokens = _norm_tokens(claim_text)
    if not tokens:
        return None, None, None

    best_score = 0.0
    best_span: Optional[Tuple[str, int, int]] = None
    for m in re.finditer(r"[^.!?\n]+[.!?\n]?", transcript):
        sent = m.group(0).strip()
        if not sent:
            continue
        low_s = sent.lower()
        hits = sum(1 for tok in tokens if tok in low_s)
        ratio = hits / len(tokens)
        if hits >= 1 and ratio >= 0.4 and ratio > best_score:
            best_score = ratio
            start = transcript.find(sent, m.start())
            if start < 0:
                start = m.start()
            best_span = (sent, start, start + len(sent))

    if best_span:
        return best_span
    return None, None, None


def extract_clinical_entities(transcript_text: str) -> List[Dict[str, Any]]:
    entities: List[Dict[str, Any]] = []
    for m in VITAL_RE.finditer(transcript_text):
        entities.append(
            {
                "text": m.group(0),
                "entityType": "vital",
                "normalizedValue": m.group(0).strip(),
                "epistemicStatus": "present",
                "temporality": "current",
                "startOffset": m.start(),
                "endOffset": m.end(),
            }
        )
    for m in re.finditer(r"\b(?:no|denies|without|negative for)\s+([a-z][a-z\s]{2,30}?)(?=[.,;\n]|$)", transcript_text, re.I):
        entities.append(
            {
                "text": m.group(0),
                "entityType": "symptom",
                "normalizedValue": m.group(1).strip().lower(),
                "epistemicStatus": "absent",
                "temporality": "current",
                "startOffset": m.start(),
                "endOffset": m.end(),
            }
        )
    return entities


def normalize_candidates(entities: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Return candidate terminology mappings only; never auto-confirm codes."""
    candidates: List[Dict[str, Any]] = []
    for ent in entities[:15]:
        etype = ent.get("entityType", "other")
        vocab = "RxNorm" if etype == "medication" else ("LOINC" if etype == "vital" else "SNOMED-CT")
        candidates.append(
            {
                "sourceText": ent.get("text", ""),
                "vocabulary": vocab,
                "code": "CANDIDATE_UNMAPPED",
                "display": ent.get("normalizedValue", ""),
                "score": 0.5,
                "isCandidateOnly": True,
            }
        )
    return candidates


def verify_soap_faithfulness(transcript_text: str, soap_note: Dict[str, Any]) -> Dict[str, Any]:
    """Deterministic quote/span hard gate + secondary faithfulness classification.

    Missing evidence is ALWAYS neutral ('unknown'), never 'contradicted'.
    """
    t0 = time.perf_counter()
    claims: List[Tuple[str, str, str, str]] = []

    subj = soap_note.get("subjective", {})
    obj = soap_note.get("objective", {})
    asmt = soap_note.get("assessment", {})
    plan = soap_note.get("plan", {})

    for section, path, val, temp in [
        ("S", "subjective.chief_complaint", subj.get("chief_complaint", ""), "current"),
        ("S", "subjective.history_of_present_illness", subj.get("history_of_present_illness", ""), "current"),
        ("O", "objective.vital_signs", obj.get("vital_signs", ""), "current"),
        ("O", "objective.physical_exam", obj.get("physical_exam", ""), "current"),
        ("O", "objective.labs_and_imaging", obj.get("labs_and_imaging", ""), "current"),
        ("A", "assessment.primary_diagnosis", asmt.get("primary_diagnosis", ""), "current"),
    ]:
        if isinstance(val, str) and not is_placeholder(val):
            claims.append((section, path, val.strip(), temp))

    for idx, rx in enumerate(plan.get("prescriptions", []) or []):
        rx_text = f"{rx.get('medication', '')} {rx.get('dosage', '')} {rx.get('frequency', '')}".strip()
        if rx_text:
            claims.append(("P", f"plan.prescriptions[{idx}]", rx_text, "planned"))

    items: List[Dict[str, Any]] = []
    for section, path, claim_text, temp in claims:
        quote, start_off, end_off = find_best_transcript_quote(transcript_text, claim_text)
        claim_neg = bool(NEGATION_RE.search(claim_text))
        epistemic = "absent" if claim_neg else "present"
        status = "unknown"

        if quote is not None:
            quote_neg = bool(NEGATION_RE.search(quote))
            claim_doses = [d.lower().replace(" ", "") for d in DOSAGE_RE.findall(claim_text)]
            quote_doses = [d.lower().replace(" ", "") for d in DOSAGE_RE.findall(quote)]
            if quote_neg != claim_neg and section != "P":
                status = "contradicted"
            elif claim_doses and quote_doses and not all(d in quote_doses for d in claim_doses):
                status = "contradicted"
            else:
                status = "supported"
        else:
            status = "unknown"

        items.append(
            {
                "claimPath": path,
                "claimText": claim_text,
                "section": section,
                "sourceQuote": quote,
                "startOffset": start_off,
                "endOffset": end_off,
                "epistemicStatus": epistemic,
                "temporality": temp,
                "status": status,
            }
        )

    latency_ms = int((time.perf_counter() - t0) * 1000)
    return {
        "items": items,
        "model_id": "deterministic-quote-gate+xlmr-secondary-stub",
        "latency_ms": latency_ms,
        "memory": measure_memory_mb(),
    }
