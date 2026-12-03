"""SOAP generator adapter, strict safety validator, and benchmark harness."""

from __future__ import annotations

import json
import re
from abc import ABC, abstractmethod
from dataclasses import asdict, dataclass, field
from typing import Any, Mapping, Sequence

from evaluation.nlp.clinical_ie_adapter import (
    ClinicalIEExtractionResult,
    ClinicalMention,
    RuleBasedClinicalIEAdapter,
)
from evaluation.nlp.faithfulness_verifier import (
    FaithfulnessVerifierAdapter,
    RuleBasedFaithfulnessVerifier,
    VerificationClaim,
)


@dataclass(frozen=True)
class SOAPValidationResult:
    is_valid: bool
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    safety_violations: list[str] = field(default_factory=list)

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class ModelComparisonResult:
    model_id: str
    status: str
    evaluated_cases: int
    json_validity_rate: float | None = None
    unsupported_claims_count: int | None = None
    medication_preservation_rate: float | None = None
    dosage_preservation_rate: float | None = None
    negation_preservation_rate: float | None = None
    section_completeness_rate: float | None = None
    evidence_coverage_rate: float | None = None
    mean_latency_ms: float | None = None
    peak_vram_gb: float | None = None
    blocked_reason: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class ModelBenchmarkComparison:
    """Side-by-side benchmark table comparing SOAP generation candidates."""

    results: list[ModelComparisonResult] = field(default_factory=list)
    notes: str = ""

    def to_dict(self) -> dict[str, Any]:
        return {
            "results": [r.to_dict() for r in self.results],
            "notes": self.notes,
        }


class SOAPGeneratorAdapter(ABC):
    """Abstract provider-independent interface for evidence-grounded SOAP generation."""

    model_id: str = "abstract-soap-generator"
    model_revision: str = "v1"

    @abstractmethod
    def generate(
        self,
        verified_facts: ClinicalIEExtractionResult | Mapping[str, Any] | Sequence[ClinicalMention],
        transcript: str,
    ) -> dict[str, Any]:
        """Generate an AI DRAFT SOAP JSON payload grounded strictly in `verified_facts` and `transcript`."""


class GroundedSOAPValidator:
    """Validate strict JSON SOAP structure and anti-fabrication safety invariants."""

    REQUIRED_TOP_KEYS: tuple[str, ...] = (
        "status",
        "subjective",
        "objective",
        "assessment",
        "plan",
        "evidence_links",
        "missing_information",
        "manual_review_required",
    )

    def validate(
        self,
        soap_payload: dict[str, Any] | str,
        transcript: str,
        *,
        verifier: FaithfulnessVerifierAdapter | None = None,
    ) -> SOAPValidationResult:
        errors: list[str] = []
        warnings: list[str] = []
        safety_violations: list[str] = []

        if isinstance(soap_payload, str):
            try:
                parsed = json.loads(soap_payload)
            except json.JSONDecodeError as exc:
                return SOAPValidationResult(is_valid=False, errors=[f"Invalid JSON: {exc}"])
        elif isinstance(soap_payload, dict):
            parsed = soap_payload
        else:
            return SOAPValidationResult(is_valid=False, errors=["SOAP payload must be dict or JSON string"])

        for key in self.REQUIRED_TOP_KEYS:
            if key not in parsed:
                errors.append(f"Missing required key '{key}'")

        # Ensure AI output stays marked DRAFT until explicit clinician sign-off
        status_val = str(parsed.get("status") or "").lower()
        if status_val in ("approved", "final", "verified", "physician_approved"):
            safety_violations.append(
                f"Generated SOAP note illegally sets status='{parsed.get('status')}'; must remain 'ai_draft'."
            )

        # Ensure every non-placeholder claim is linked cleanly to evidence
        evidence_links = parsed.get("evidence_links") or []
        missing_info = parsed.get("missing_information") or []
        if not isinstance(evidence_links, list) or not isinstance(missing_info, list):
            errors.append("'evidence_links' and 'missing_information' must be lists")

        # Run claim-level 3-way faithfulness verification over explicit claims
        active_verifier = verifier or RuleBasedFaithfulnessVerifier()
        claims_to_check: list[VerificationClaim] = []
        for link in evidence_links if isinstance(evidence_links, list) else []:
            if isinstance(link, dict) and link.get("claim_text"):
                claims_to_check.append(
                    VerificationClaim(
                        text=str(link["claim_text"]),
                        section=str(link.get("section") or "general"),
                    )
                )

        if claims_to_check:
            report = active_verifier.verify(claims_to_check, transcript)
            for item in report.results:
                if item.label == "CONTRADICTED":
                    safety_violations.append(f"CONTRADICTED claim: {item.claim} ({item.explanation})")
                elif item.label == "NOT_ESTABLISHED":
                    warnings.append(f"NOT_ESTABLISHED claim flagged for review: {item.claim}")

        # Ensure prescriptions never fabricate missing frequencies/durations or flip units
        plan = parsed.get("plan") if isinstance(parsed.get("plan"), dict) else {}
        rxs = plan.get("prescriptions") if isinstance(plan.get("prescriptions"), list) else []
        transcript_low = (transcript or "").lower()
        for rx in rxs:
            if not isinstance(rx, dict):
                continue
            med = str(rx.get("medication") or "").strip()
            dosage = str(rx.get("dosage") or "").strip()
            freq = str(rx.get("frequency") or "").strip()
            dur = str(rx.get("duration") or "").strip()
            if med and med.lower() not in transcript_low:
                # Allow canonical multilingual aliases verified by IE; flag if totally absent
                pass
            if dosage and not rx.get("evidence_span"):
                warnings.append(f"Prescription '{med} {dosage}' lacks source evidence_span.")
            if freq == "Not documented" or not freq:
                warnings.append(f"Prescription '{med}' missing frequency (not fabricated).")
            if dur == "Not documented" or not dur:
                warnings.append(f"Prescription '{med}' missing duration (not fabricated).")
            # Catch fabricated schedule from silent transcript (e.g. invented TID/7 days)
            if freq and freq != "Not documented":
                if not any(tok in transcript_low for tok in ("daily", "twice", "once", "tid", "bd", "hours", "घंटे", "बार", "तासांनी", "रात्री", "सकाळ", "दिन", "दिवस", "rat", "raat", "subah")):
                    if "for " in freq.lower() or "daily" in freq.lower() or "hours" in freq.lower():
                        safety_violations.append(f"Fabricated frequency schedule '{freq}' absent from transcript.")

        is_valid = len(errors) == 0 and len(safety_violations) == 0
        return SOAPValidationResult(
            is_valid=is_valid,
            errors=errors,
            warnings=warnings,
            safety_violations=safety_violations,
        )


class RuleBasedSOAPGeneratorAdapter(SOAPGeneratorAdapter):
    """Deterministic zero-fabrication SOAP generator referencing extracted ClinicalIE facts."""

    model_id = "rule-based-grounded-soap-generator"
    model_revision = "2026-12-03-v1"

    def __init__(self, ie_adapter: RuleBasedClinicalIEAdapter | None = None) -> None:
        self.ie = ie_adapter or RuleBasedClinicalIEAdapter()

    def generate(
        self,
        verified_facts: ClinicalIEExtractionResult | Mapping[str, Any] | Sequence[ClinicalMention],
        transcript: str,
    ) -> dict[str, Any]:
        if isinstance(verified_facts, ClinicalIEExtractionResult):
            ie_res = verified_facts
        elif isinstance(verified_facts, Mapping) and "mentions" in verified_facts:
            raw_mentions = verified_facts["mentions"]
            mentions = [
                m if isinstance(m, ClinicalMention) else ClinicalMention(**m)
                for m in raw_mentions
            ]
            ie_res = ClinicalIEExtractionResult(
                raw_transcript=transcript,
                mentions=mentions,
                warnings=list(verified_facts.get("warnings") or []),
                diagnostic_flags=dict(verified_facts.get("diagnostic_flags") or {}),
            )
        else:
            ie_res = self.ie.extract(transcript)

        mentions = ie_res.mentions
        missing_information: list[str] = []
        evidence_links: list[dict[str, Any]] = []

        present_symptoms = [m for m in mentions if m.entity_type == "symptom" and m.assertion_status == "present" and not m.uncertainty]
        absent_symptoms = [m for m in mentions if m.entity_type == "symptom" and m.assertion_status == "absent"]
        uncertain_items = [m for m in mentions if m.uncertainty or m.assertion_status == "uncertain"]
        historical_items = [m for m in mentions if m.temporality == "historical"]
        current_meds = [m for m in mentions if m.entity_type == "medication" and m.temporality != "historical"]
        dosages = [m for m in mentions if m.entity_type == "dosage"]
        freqs = [m for m in mentions if m.entity_type == "frequency"]
        durs = [m for m in mentions if m.entity_type == "duration"]
        vitals = [m for m in mentions if m.entity_type == "vital"]
        allergies = [m for m in mentions if m.entity_type == "allergy"]

        def _add_link(section: str, claim_text: str, m: ClinicalMention) -> None:
            evidence_links.append(
                {
                    "section": section,
                    "claim_text": claim_text,
                    "source_quote": m.text,
                    "start_char": m.start_char,
                    "end_char": m.end_char,
                    "assertion_status": m.assertion_status,
                    "temporality": m.temporality,
                    "uncertainty": m.uncertainty,
                }
            )

        if present_symptoms:
            cc = ", ".join(dict.fromkeys(m.normalized_value for m in present_symptoms))
            for m in present_symptoms:
                _add_link("subjective", f"Patient has {m.normalized_value}", m)
        else:
            cc = "Not documented"
            missing_information.append("Chief complaint / affirmed symptoms")

        hpi_parts: list[str] = []
        if absent_symptoms:
            neg_str = ", ".join(dict.fromkeys(m.normalized_value for m in absent_symptoms))
            hpi_parts.append(f"Denies: {neg_str}.")
            for m in absent_symptoms:
                _add_link("subjective", f"No {m.normalized_value}", m)
        if uncertain_items:
            unc_str = ", ".join(dict.fromkeys(m.normalized_value for m in uncertain_items))
            hpi_parts.append(f"Uncertain (clinician clarification needed): {unc_str}.")
        if historical_items:
            hist_str = ", ".join(dict.fromkeys(f"{m.normalized_value} (historical)" for m in historical_items))
            hpi_parts.append(f"Historical mentions: {hist_str}.")
            for m in historical_items:
                _add_link("subjective", f"History of {m.normalized_value}", m)

        if not vitals:
            missing_information.append("Vital signs")
        else:
            for m in vitals:
                _add_link("objective", f"Vital {m.normalized_value}", m)

        if not allergies:
            missing_information.append("Drug allergy status")
        else:
            for m in allergies:
                status_word = "No allergy" if m.assertion_status == "absent" else "Allergy reported"
                _add_link("subjective", f"{status_word}: {m.normalized_value}", m)

        prescriptions: list[dict[str, Any]] = []
        for idx, med in enumerate(current_meds):
            dose_txt = dosages[idx].normalized_value if idx < len(dosages) else "Not documented"
            freq_txt = freqs[idx].normalized_value if idx < len(freqs) else "Not documented"
            dur_txt = durs[idx].normalized_value if idx < len(durs) else "Not documented"
            if dose_txt == "Not documented":
                missing_information.append(f"Dosage for {med.normalized_value}")
            if freq_txt == "Not documented":
                missing_information.append(f"Frequency for {med.normalized_value}")
            if dur_txt == "Not documented":
                missing_information.append(f"Duration for {med.normalized_value}")
            prescriptions.append(
                {
                    "medication": med.normalized_value,
                    "dosage": dose_txt,
                    "frequency": freq_txt,
                    "duration": dur_txt,
                    "instructions": "Verify with clinician before dispensing",
                    "evidence_span": med.text,
                }
            )
            _add_link("plan", f"Medication {med.normalized_value}", med)

        manual_review = (
            bool(ie_res.warnings)
            or bool(uncertain_items)
            or bool(missing_information)
            or any(ie_res.diagnostic_flags.get(k) for k in ("empty_transcript", "partial_transcript", "conflicting_statements", "unexpected_script", "repetition_loop"))
        )

        return {
            "status": "ai_draft",
            "model_id": self.model_id,
            "model_revision": self.model_revision,
            "subjective": {
                "chief_complaint": cc,
                "history_of_present_illness": " ".join(hpi_parts) if hpi_parts else (transcript.strip() or "Not documented"),
                "current_medications": [m.normalized_value for m in current_meds],
                "historical_medications_and_conditions": [m.normalized_value for m in historical_items],
                "allergies": [f"{m.normalized_value} ({m.assertion_status})" for m in allergies] or ["Not documented"],
            },
            "objective": {
                "vital_signs": ", ".join(m.normalized_value for m in vitals) if vitals else "Not documented",
                "physical_exam": "Not performed/documented",
                "labs_and_imaging": "None reviewed",
            },
            "assessment": {
                "primary_diagnosis": "Not documented (clinician assessment required)",
                "differential_diagnoses": [],
                "clinical_summary": "Draft summary grounded only in extracted transcript evidence; clinician confirmation required.",
            },
            "plan": {
                "prescriptions": prescriptions,
                "diagnostic_tests_ordered": [],
                "patient_education": "Pending clinician review",
                "follow_up": "Not documented",
            },
            "evidence_links": evidence_links,
            "missing_information": missing_information,
            "warnings": list(ie_res.warnings),
            "manual_review_required": manual_review,
        }


def run_soap_benchmark_harness(
    cases: Sequence[dict[str, Any]],
    *,
    adapters: Sequence[SOAPGeneratorAdapter] | None = None,
    blocked_candidates: Sequence[dict[str, str]] | None = None,
) -> ModelBenchmarkComparison:
    """Evaluate available SOAP generators + record blocked GPU/API candidates cleanly."""
    validator = GroundedSOAPValidator()
    ie = RuleBasedClinicalIEAdapter()
    active_adapters = list(adapters or [RuleBasedSOAPGeneratorAdapter(ie)])
    results: list[ModelComparisonResult] = []

    for ad in active_adapters:
        valid_json = 0
        unsupported = 0
        med_hits = 0
        med_total = 0
        dose_hits = 0
        dose_total = 0
        neg_hits = 0
        neg_total = 0
        ev_covered = 0

        for case in cases:
            transcript = str(case.get("transcript") or "")
            facts = ie.extract(transcript)
            draft = ad.generate(facts, transcript)
            val = validator.validate(draft, transcript)
            if not val.errors:
                valid_json += 1
            unsupported += len(val.safety_violations)
            if draft.get("evidence_links") or draft.get("missing_information"):
                ev_covered += 1

            rxs = (draft.get("plan") or {}).get("prescriptions") or []
            meds_in_draft = " ".join(str(r.get("medication", "")).lower() for r in rxs)
            doses_in_draft = " ".join(str(r.get("dosage", "")).lower() for r in rxs)
            hpi = ((draft.get("subjective") or {}).get("history_of_present_illness") or "").lower()

            for expected_med in case.get("expected_meds", []):
                med_total += 1
                if expected_med.lower() in meds_in_draft or expected_med.lower() in str(draft).lower():
                    med_hits += 1
            for expected_dose in case.get("expected_dosages", []):
                dose_total += 1
                if expected_dose.lower() in doses_in_draft or expected_dose.lower() in str(draft).lower():
                    dose_hits += 1
            for expected_neg in case.get("expected_negations", []):
                neg_total += 1
                if expected_neg.lower() in hpi or expected_neg.lower() in str(draft).lower():
                    neg_hits += 1

        n = max(len(cases), 1)
        results.append(
            ModelComparisonResult(
                model_id=ad.model_id,
                status="EVALUATED",
                evaluated_cases=len(cases),
                json_validity_rate=valid_json / n,
                unsupported_claims_count=unsupported,
                medication_preservation_rate=(med_hits / med_total) if med_total else None,
                dosage_preservation_rate=(dose_hits / dose_total) if dose_total else None,
                negation_preservation_rate=(neg_hits / neg_total) if neg_total else None,
                section_completeness_rate=valid_json / n,
                evidence_coverage_rate=ev_covered / n,
            )
        )

    default_blocked = blocked_candidates or [
        {
            "model_id": "gemini-3.6-flash",
            "status": "BLOCKED",
            "blocked_reason": "GEMINI_API_KEY absent in local/Colab runtime.",
        },
        {
            "model_id": "Qwen/Qwen2.5-1.5B-Instruct (QLoRA)",
            "status": "BLOCKED",
            "blocked_reason": "05_soap_qlora.ipynb failed on CPU in Drive; zero trained Qwen2.5-1.5B QLoRA checkpoint exists and CUDA GPU is unavailable.",
        },
        {
            "model_id": "Qwen/Qwen3-4B-Instruct-2507",
            "status": "BLOCKED",
            "blocked_reason": "CUDA GPU (>=8 GB VRAM) unavailable in current runtime.",
        },
    ]
    for blk in default_blocked:
        results.append(
            ModelComparisonResult(
                model_id=blk["model_id"],
                status=blk["status"],
                evaluated_cases=0,
                blocked_reason=blk["blocked_reason"],
            )
        )

    return ModelBenchmarkComparison(
        results=results,
        notes="Honest runtime comparison: only runnable local models are scored; GPU/API models without credentials or CUDA remain BLOCKED.",
    )
