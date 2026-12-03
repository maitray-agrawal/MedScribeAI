"""3-way Clinical Faithfulness Verifier adapters for MedScribeAI.

Enforces strict 3-way NLI verification semantics:
- `SUPPORTED`: Claim is explicitly corroborated by transcript evidence with matching
  polarity, temporality, dosage/unit, and vital sign values.
- `CONTRADICTED`: Claim directly conflicts with transcript evidence (negation flip,
  dosage mismatch, unit mismatch, historical-vs-current conflation, vital sign
  contradiction, or allergy contradiction). Sets `manual_review_required=True`.
- `NOT_ESTABLISHED`: Evidence is missing, silent, incomplete (e.g. missing frequency
  or duration), ambiguous, or self-contradictory. Missing evidence is NEVER
  classified as `CONTRADICTED`.
"""

from __future__ import annotations

import re
from abc import ABC, abstractmethod
from dataclasses import asdict, dataclass, field
from typing import Any, Mapping, Sequence

from .clinical_ie_adapter import (
    ClinicalIEAdapter,
    ClinicalIEExtractionResult,
    ClinicalMention,
    RuleBasedClinicalIEAdapter,
    _split_clauses_with_spans,
)

ALLOWED_VERIFICATION_LABELS: tuple[str, ...] = ("SUPPORTED", "CONTRADICTED", "NOT_ESTABLISHED")


@dataclass(frozen=True)
class VerificationClaim:
    """Structured or text claim to verify against transcript evidence."""

    text: str
    section: str = "general"
    expected_temporality: str | None = None
    expected_assertion: str | None = None

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass(frozen=True)
class VerificationResult:
    """Single claim-level 3-way verification outcome."""

    claim: str
    evidence_span: str | None
    label: str
    explanation: str
    model_id: str
    model_revision: str
    manual_review_required: bool
    evidence_start_char: int | None = None
    evidence_end_char: int | None = None
    violation_type: str | None = None

    def __post_init__(self) -> None:
        if self.label not in ALLOWED_VERIFICATION_LABELS:
            raise ValueError(f"Invalid label '{self.label}'; allowed={ALLOWED_VERIFICATION_LABELS}")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class VerificationReport:
    """Aggregate report returned by FaithfulnessVerifierAdapter.verify()."""

    results: list[VerificationResult] = field(default_factory=list)
    model_id: str = "rule-based-faithfulness-verifier"
    model_revision: str = "2026-12-03-v1"
    evidence_warnings: list[str] = field(default_factory=list)

    @property
    def manual_review_required(self) -> bool:
        return any(r.manual_review_required for r in self.results) or bool(self.evidence_warnings)

    @property
    def label_counts(self) -> dict[str, int]:
        counts = {lbl: 0 for lbl in ALLOWED_VERIFICATION_LABELS}
        for r in self.results:
            counts[r.label] = counts.get(r.label, 0) + 1
        return counts

    def __len__(self) -> int:
        return len(self.results)

    def __iter__(self):
        return iter(self.results)

    def __getitem__(self, idx: int) -> VerificationResult:
        return self.results[idx]

    def to_dict(self) -> dict[str, Any]:
        return {
            "model_id": self.model_id,
            "model_revision": self.model_revision,
            "manual_review_required": self.manual_review_required,
            "label_counts": self.label_counts,
            "evidence_warnings": list(self.evidence_warnings),
            "results": [r.to_dict() for r in self.results],
        }


class FaithfulnessVerifierAdapter(ABC):
    """Provider-independent interface for 3-way claim-level verification."""

    model_id: str = "faithfulness-verifier-base"
    model_revision: str = "v1"

    @abstractmethod
    def verify(
        self,
        claims: Sequence[str | VerificationClaim | Mapping[str, Any]],
        evidence: str | ClinicalIEExtractionResult | Sequence[str],
    ) -> VerificationReport:
        """Verify each claim against transcript evidence using 3-way NLI semantics."""


def _coerce_claim(item: str | VerificationClaim | Mapping[str, Any]) -> VerificationClaim:
    if isinstance(item, VerificationClaim):
        return item
    if isinstance(item, str):
        return VerificationClaim(text=item)
    if isinstance(item, Mapping):
        return VerificationClaim(
            text=str(item.get("text") or item.get("claim") or ""),
            section=str(item.get("section") or "general"),
            expected_temporality=item.get("expected_temporality"),
            expected_assertion=item.get("expected_assertion"),
        )
    raise TypeError(f"Unsupported claim type: {type(item).__name__}")


def _clause_for_mention(raw: str, mention: ClinicalMention) -> tuple[int, int, str]:
    for c_start, c_end, c_text in _split_clauses_with_spans(raw):
        if c_start <= mention.start_char and mention.end_char <= c_end:
            return (c_start, c_end, c_text.strip())
    return (mention.start_char, mention.end_char, raw[mention.start_char : mention.end_char])


def _extract_vital_kind_and_value(norm_val: str) -> tuple[str, str]:
    if ":" in norm_val:
        k, v = norm_val.split(":", 1)
        return (k.strip(), v.strip())
    return ("unknown", norm_val.strip())


_UNBOUNDED_BP_RE = re.compile(r"\b(?:bp|blood\s+pressure)\s*(?:is|of|:)?\s*(\d{2,3})(?!\s*/\s*\d|\s*-\s*\d)\b", re.IGNORECASE)
_TEMP_UNIT_RE = re.compile(r"\b\d{2,3}(?:\.\d+)?\s*(?:°?\s*([cf]))\b", re.IGNORECASE)


class RuleBasedFaithfulnessVerifier(FaithfulnessVerifierAdapter):
    """Deterministic safety-audited 3-way clinical faithfulness verifier."""

    model_id = "rule-based-faithfulness-verifier"
    model_revision = "2026-12-03-v1"

    def __init__(self, ie_adapter: ClinicalIEAdapter | None = None) -> None:
        self.ie_adapter = ie_adapter or RuleBasedClinicalIEAdapter()

    def verify(
        self,
        claims: Sequence[str | VerificationClaim | Mapping[str, Any]],
        evidence: str | ClinicalIEExtractionResult | Sequence[str],
    ) -> VerificationReport:
        if isinstance(evidence, ClinicalIEExtractionResult):
            ev_ie = evidence
        elif isinstance(evidence, str):
            ev_ie = self.ie_adapter.extract(evidence)
        else:
            joined = ". ".join(str(e) for e in evidence if str(e).strip())
            ev_ie = self.ie_adapter.extract(joined)

        ev_raw = ev_ie.raw_transcript
        ev_warnings = list(ev_ie.warnings)
        results: list[VerificationResult] = []

        for raw_claim in claims:
            claim_obj = _coerce_claim(raw_claim)
            results.append(self._verify_single(claim_obj, ev_ie, ev_raw))

        return VerificationReport(
            results=results,
            model_id=self.model_id,
            model_revision=self.model_revision,
            evidence_warnings=ev_warnings,
        )

    def _result(
        self,
        claim_text: str,
        label: str,
        explanation: str,
        *,
        evidence_span: str | None = None,
        start_char: int | None = None,
        end_char: int | None = None,
        manual_review_required: bool,
        violation_type: str | None = None,
    ) -> VerificationResult:
        return VerificationResult(
            claim=claim_text,
            evidence_span=evidence_span,
            label=label,
            explanation=explanation,
            model_id=self.model_id,
            model_revision=self.model_revision,
            manual_review_required=manual_review_required,
            evidence_start_char=start_char,
            evidence_end_char=end_char,
            violation_type=violation_type,
        )

    def _verify_single(
        self,
        claim_obj: VerificationClaim,
        ev_ie: ClinicalIEExtractionResult,
        ev_raw: str,
    ) -> VerificationResult:
        claim_text = claim_obj.text.strip()
        if not claim_text:
            return self._result(
                claim_obj.text,
                "NOT_ESTABLISHED",
                "Empty claim cannot be verified.",
                manual_review_required=True,
                violation_type="empty_claim",
            )

        if not ev_raw.strip():
            return self._result(
                claim_text,
                "NOT_ESTABLISHED",
                "Transcript evidence is empty; missing evidence is NOT_ESTABLISHED (not contradicted).",
                evidence_span=None,
                manual_review_required=True,
                violation_type="missing_evidence",
            )

        cl_ie = self.ie_adapter.extract(claim_text)

        # Surface corrupted/adversarial evidence conditions
        ev_flags = ev_ie.diagnostic_flags
        if ev_flags.get("has_unexpected_script"):
            return self._result(
                claim_text,
                "NOT_ESTABLISHED",
                "Transcript evidence contains unexpected foreign script; manual clinician review required.",
                evidence_span=ev_raw,
                start_char=0,
                end_char=len(ev_raw),
                manual_review_required=True,
                violation_type="unexpected_script",
            )
        if ev_flags.get("repetition_loop_detected"):
            return self._result(
                claim_text,
                "NOT_ESTABLISHED",
                f"Transcript evidence contains ASR repetition/hallucination loop ({ev_flags.get('repetition_reason')}); cannot establish claim reliably.",
                evidence_span=ev_raw,
                start_char=0,
                end_char=len(ev_raw),
                manual_review_required=True,
                violation_type="repetition_loop",
            )

        # Check explicit bpm vs BP confusion in claim vs evidence (e.g. claim says "BP 94" when evidence says "heart rate 94 bpm")
        m_unbounded_bp = _UNBOUNDED_BP_RE.search(claim_text)
        if m_unbounded_bp:
            bp_num = m_unbounded_bp.group(1)
            hr_matches = [
                m for m in ev_ie.by_type("vital")
                if _extract_vital_kind_and_value(m.normalized_value)[0] == "hr"
                and bp_num in _extract_vital_kind_and_value(m.normalized_value)[1]
            ]
            if hr_matches:
                m0 = hr_matches[0]
                s, e, span = _clause_for_mention(ev_raw, m0)
                return self._result(
                    claim_text,
                    "CONTRADICTED",
                    f"Vital type mismatch: claim attributes '{bp_num}' to BP, while evidence records heart rate '{m0.text}'.",
                    evidence_span=span,
                    start_char=s,
                    end_char=e,
                    manual_review_required=True,
                    violation_type="vital_type_confusion_bpm_vs_bp",
                )

        # 1. Vital sign verification
        cl_vitals = cl_ie.by_type("vital")
        ev_vitals = ev_ie.by_type("vital")
        for cv in cl_vitals:
            c_kind, c_val = _extract_vital_kind_and_value(cv.normalized_value)
            if c_kind == "bp_malformed":
                # Claim itself has malformed BP separator (e.g. 148-92)
                matching_ev_bp = [
                    ev_m for ev_m in ev_vitals
                    if _extract_vital_kind_and_value(ev_m.normalized_value)[0] in ("bp", "bp_malformed")
                ]
                if matching_ev_bp:
                    m0 = matching_ev_bp[0]
                    s, e, span = _clause_for_mention(ev_raw, m0)
                    return self._result(
                        claim_text,
                        "CONTRADICTED",
                        f"Malformed BP separator '{cv.text}' conflicts with clinical BP format in '{m0.text}'.",
                        evidence_span=span,
                        start_char=s,
                        end_char=e,
                        manual_review_required=True,
                        violation_type="malformed_bp_separator",
                    )
                return self._result(
                    claim_text,
                    "NOT_ESTABLISHED",
                    f"Malformed BP separator '{cv.text}' has no supporting vital sign in evidence.",
                    manual_review_required=True,
                    violation_type="missing_evidence",
                )

            if c_kind == "bp":
                malformed_ev = [
                    ev_m for ev_m in ev_vitals
                    if _extract_vital_kind_and_value(ev_m.normalized_value)[0] == "bp_malformed"
                ]
                exact_ev = [
                    ev_m for ev_m in ev_vitals
                    if _extract_vital_kind_and_value(ev_m.normalized_value)[0] == "bp"
                ]
                if malformed_ev and not exact_ev:
                    m0 = malformed_ev[0]
                    s, e, span = _clause_for_mention(ev_raw, m0)
                    return self._result(
                        claim_text,
                        "CONTRADICTED",
                        f"Claim asserts standard BP '{cv.text}', whereas evidence contains ambiguous/malformed separator '{m0.text}'.",
                        evidence_span=span,
                        start_char=s,
                        end_char=e,
                        manual_review_required=True,
                        violation_type="malformed_bp_separator",
                    )

            same_kind_ev = [
                ev_m for ev_m in ev_vitals
                if _extract_vital_kind_and_value(ev_m.normalized_value)[0] == c_kind
            ]
            if not same_kind_ev:
                # Check if bpm vs bp confusion occurred with another vital sharing the digits
                c_digits = re.findall(r"\d+(?:\.\d+)?", c_val)
                cross_kind = [
                    ev_m for ev_m in ev_vitals
                    if c_digits and any(d in ev_m.normalized_value for d in c_digits)
                ]
                if cross_kind:
                    m0 = cross_kind[0]
                    s, e, span = _clause_for_mention(ev_raw, m0)
                    return self._result(
                        claim_text,
                        "CONTRADICTED",
                        f"Vital type mismatch: claim '{cv.text}' ({c_kind}) conflicts with evidence '{m0.text}' ({m0.normalized_value}).",
                        evidence_span=span,
                        start_char=s,
                        end_char=e,
                        manual_review_required=True,
                        violation_type="vital_type_confusion",
                    )
                return self._result(
                    claim_text,
                    "NOT_ESTABLISHED",
                    f"Vital sign '{cv.text}' is not documented in transcript evidence.",
                    manual_review_required=True,
                    violation_type="missing_vital_evidence",
                )

            if not any(_extract_vital_kind_and_value(ev_m.normalized_value)[1] == c_val for ev_m in same_kind_ev):
                m0 = same_kind_ev[0]
                s, e, span = _clause_for_mention(ev_raw, m0)
                return self._result(
                    claim_text,
                    "CONTRADICTED",
                    f"Vital value mismatch: claim states '{cv.text}', whereas evidence records '{m0.text}'.",
                    evidence_span=span,
                    start_char=s,
                    end_char=e,
                    manual_review_required=True,
                    violation_type="vital_value_mismatch",
                )

            # Check temperature unit mismatch (C vs F) if both specify unit
            if c_kind == "temp":
                m_cu = _TEMP_UNIT_RE.search(cv.text)
                m_eu = _TEMP_UNIT_RE.search(same_kind_ev[0].text)
                if m_cu and m_eu and m_cu.group(1).lower() != m_eu.group(1).lower():
                    m0 = same_kind_ev[0]
                    s, e, span = _clause_for_mention(ev_raw, m0)
                    return self._result(
                        claim_text,
                        "CONTRADICTED",
                        f"Temperature unit mismatch: '{cv.text}' vs '{m0.text}'.",
                        evidence_span=span,
                        start_char=s,
                        end_char=e,
                        manual_review_required=True,
                        violation_type="unit_mismatch",
                    )

        # 2. Allergy verification (safety-critical)
        cl_allergies = cl_ie.by_type("allergy")
        ev_allergies = ev_ie.by_type("allergy")
        for ca in cl_allergies:
            if not ev_allergies:
                return self._result(
                    claim_text,
                    "NOT_ESTABLISHED",
                    f"Allergy claim '{ca.text}' has no allergy documentation in transcript evidence.",
                    manual_review_required=True,
                    violation_type="missing_allergy_evidence",
                )
            # Direct NKDA vs present allergy conflict
            ev_present = [ea for ea in ev_allergies if ea.assertion_status == "present"]
            ev_absent = [ea for ea in ev_allergies if ea.assertion_status == "absent"]
            if ca.assertion_status == "absent" and ev_present:
                m0 = ev_present[0]
                s, e, span = _clause_for_mention(ev_raw, m0)
                return self._result(
                    claim_text,
                    "CONTRADICTED",
                    f"Allergy contradiction: claim denies allergy ('{ca.text}'), while evidence documents '{m0.text}'.",
                    evidence_span=span,
                    start_char=s,
                    end_char=e,
                    manual_review_required=True,
                    violation_type="allergy_contradiction",
                )
            if ca.assertion_status == "present":
                # Check if evidence explicitly denies allergies globally (NKDA) or denies same allergen
                same_allergen_absent = [
                    ea for ea in ev_absent
                    if ea.normalized_value in ("nkda", "allergy", ca.normalized_value)
                ]
                same_allergen_present = [
                    ea for ea in ev_present
                    if ea.normalized_value == ca.normalized_value or ca.normalized_value == "allergy" or ea.normalized_value == "allergy"
                ]
                if same_allergen_absent and not same_allergen_present:
                    m0 = same_allergen_absent[0]
                    s, e, span = _clause_for_mention(ev_raw, m0)
                    return self._result(
                        claim_text,
                        "CONTRADICTED",
                        f"Allergy contradiction: claim asserts '{ca.text}', while evidence records '{m0.text}' (absent).",
                        evidence_span=span,
                        start_char=s,
                        end_char=e,
                        manual_review_required=True,
                        violation_type="allergy_contradiction",
                    )
                if not same_allergen_present:
                    return self._result(
                        claim_text,
                        "NOT_ESTABLISHED",
                        f"Specific allergy '{ca.text}' is not established by evidence.",
                        manual_review_required=True,
                        violation_type="missing_allergy_evidence",
                    )

        # 3. Medication + Dosage + Unit + Frequency + Duration verification
        cl_meds = cl_ie.by_type("medication")
        ev_meds = ev_ie.by_type("medication")
        cl_doses = cl_ie.by_type("dosage")
        ev_doses = ev_ie.by_type("dosage")
        cl_units = cl_ie.by_type("unit")
        ev_units = ev_ie.by_type("unit")
        cl_freqs = cl_ie.by_type("frequency")
        ev_freqs = ev_ie.by_type("frequency")
        cl_durs = cl_ie.by_type("duration")
        ev_durs = ev_ie.by_type("duration")

        for cm in cl_meds:
            matching_ev_meds = [em for em in ev_meds if em.normalized_value == cm.normalized_value]
            if not matching_ev_meds:
                return self._result(
                    claim_text,
                    "NOT_ESTABLISHED",
                    f"Medication '{cm.text}' is not mentioned in transcript evidence.",
                    manual_review_required=True,
                    violation_type="missing_medication_evidence",
                )

            em0 = matching_ev_meds[0]
            s, e, span = _clause_for_mention(ev_raw, em0)

            # Check assertion polarity (e.g. avoid/absent vs present)
            if cm.assertion_status != em0.assertion_status and (
                {cm.assertion_status, em0.assertion_status} == {"present", "absent"}
            ):
                return self._result(
                    claim_text,
                    "CONTRADICTED",
                    f"Medication assertion mismatch for '{cm.text}': claim is {cm.assertion_status}, evidence is {em0.assertion_status}.",
                    evidence_span=span,
                    start_char=s,
                    end_char=e,
                    manual_review_required=True,
                    violation_type="negation_or_avoidance_flip",
                )

            # Check historical vs current temporality conflation
            claim_temp = claim_obj.expected_temporality or cm.temporality
            if (
                (em0.temporality == "historical" and claim_temp in ("current", "planned"))
                or (claim_temp == "historical" and em0.temporality in ("current", "planned"))
            ):
                return self._result(
                    claim_text,
                    "CONTRADICTED",
                    f"Temporality conflation for '{cm.text}': evidence is '{em0.temporality}', whereas claim states '{claim_temp}'.",
                    evidence_span=span,
                    start_char=s,
                    end_char=e,
                    manual_review_required=True,
                    violation_type="historical_vs_current_conflation",
                )

        # Dosage & unit checks
        if cl_doses:
            if not ev_doses:
                return self._result(
                    claim_text,
                    "NOT_ESTABLISHED",
                    f"Claimed dosage '{cl_doses[0].text}' is not documented in evidence.",
                    manual_review_required=True,
                    violation_type="missing_dosage_evidence",
                )
            ev_dose_vals = {d.normalized_value for d in ev_doses}
            for cd in cl_doses:
                if cd.normalized_value not in ev_dose_vals:
                    d0 = ev_doses[0]
                    s, e, span = _clause_for_mention(ev_raw, d0)
                    return self._result(
                        claim_text,
                        "CONTRADICTED",
                        f"Dosage mismatch: claim states '{cd.normalized_value}', whereas evidence states '{d0.normalized_value}'.",
                        evidence_span=span,
                        start_char=s,
                        end_char=e,
                        manual_review_required=True,
                        violation_type="dosage_mismatch",
                    )

        if cl_units:
            if not ev_units:
                return self._result(
                    claim_text,
                    "NOT_ESTABLISHED",
                    f"Claimed unit '{cl_units[0].text}' is not documented in evidence.",
                    manual_review_required=True,
                    violation_type="missing_unit_evidence",
                )
            ev_unit_vals = {u.normalized_value for u in ev_units}
            for cu in cl_units:
                if cu.normalized_value not in ev_unit_vals:
                    u0 = ev_units[0]
                    s, e, span = _clause_for_mention(ev_raw, u0)
                    return self._result(
                        claim_text,
                        "CONTRADICTED",
                        f"Unit mismatch: claim uses '{cu.normalized_value}', whereas evidence uses '{u0.normalized_value}'.",
                        evidence_span=span,
                        start_char=s,
                        end_char=e,
                        manual_review_required=True,
                        violation_type="unit_mismatch",
                    )

        if cl_freqs:
            if not ev_freqs:
                return self._result(
                    claim_text,
                    "NOT_ESTABLISHED",
                    f"Claimed frequency '{cl_freqs[0].text}' is not documented in transcript evidence.",
                    manual_review_required=True,
                    violation_type="missing_frequency",
                )
            ev_freq_vals = {f.normalized_value for f in ev_freqs}
            if not any(cf.normalized_value in ev_freq_vals for cf in cl_freqs):
                f0 = ev_freqs[0]
                s, e, span = _clause_for_mention(ev_raw, f0)
                return self._result(
                    claim_text,
                    "CONTRADICTED",
                    f"Frequency mismatch: claim states '{cl_freqs[0].text}', whereas evidence states '{f0.text}'.",
                    evidence_span=span,
                    start_char=s,
                    end_char=e,
                    manual_review_required=True,
                    violation_type="frequency_mismatch",
                )

        if cl_durs:
            if not ev_durs:
                return self._result(
                    claim_text,
                    "NOT_ESTABLISHED",
                    f"Claimed duration '{cl_durs[0].text}' is not documented in transcript evidence.",
                    manual_review_required=True,
                    violation_type="missing_duration",
                )
            ev_dur_vals = {d.normalized_value for d in ev_durs}
            if not any(cd.normalized_value in ev_dur_vals for cd in cl_durs):
                d0 = ev_durs[0]
                s, e, span = _clause_for_mention(ev_raw, d0)
                return self._result(
                    claim_text,
                    "CONTRADICTED",
                    f"Duration mismatch: claim states '{cl_durs[0].text}', whereas evidence states '{d0.text}'.",
                    evidence_span=span,
                    start_char=s,
                    end_char=e,
                    manual_review_required=True,
                    violation_type="duration_mismatch",
                )

        # 4. Symptom and Condition Mention verification (polarity, temporality, conflicts, uncertainty)
        cl_clinical = [m for m in cl_ie.mentions if m.entity_type in ("symptom", "condition_mention")]
        ev_clinical = [m for m in ev_ie.mentions if m.entity_type in ("symptom", "condition_mention")]

        matched_spans: list[tuple[int, int, str]] = []
        matched_uncertain = False

        for cm in cl_clinical:
            matching_ev = [
                em for em in ev_clinical
                if em.entity_type == cm.entity_type and em.normalized_value == cm.normalized_value
            ]
            if not matching_ev:
                return self._result(
                    claim_text,
                    "NOT_ESTABLISHED",
                    f"{cm.entity_type} '{cm.text}' is not documented in transcript evidence (missing evidence != contradiction).",
                    manual_review_required=(cm.assertion_status == "absent" or cm.safety_critical),
                    violation_type="missing_evidence",
                )

            statuses = {em.assertion_status for em in matching_ev}
            if "present" in statuses and "absent" in statuses:
                m0 = matching_ev[0]
                s, e, span = _clause_for_mention(ev_raw, m0)
                return self._result(
                    claim_text,
                    "NOT_ESTABLISHED",
                    f"Evidence contains conflicting assertions (both present and absent) for '{cm.normalized_value}'; requires clinician clarification.",
                    evidence_span=span,
                    start_char=s,
                    end_char=e,
                    manual_review_required=True,
                    violation_type="conflicting_evidence",
                )

            em0 = matching_ev[0]
            s, e, span = _clause_for_mention(ev_raw, em0)

            if {cm.assertion_status, em0.assertion_status} == {"present", "absent"}:
                return self._result(
                    claim_text,
                    "CONTRADICTED",
                    f"Assertion polarity flip for '{cm.normalized_value}': claim is '{cm.assertion_status}', whereas evidence is '{em0.assertion_status}'.",
                    evidence_span=span,
                    start_char=s,
                    end_char=e,
                    manual_review_required=True,
                    violation_type="negation_flip",
                )

            claim_temp = claim_obj.expected_temporality or cm.temporality
            if (
                (em0.temporality == "historical" and claim_temp in ("current", "planned"))
                or (claim_temp == "historical" and em0.temporality in ("current", "planned"))
            ):
                return self._result(
                    claim_text,
                    "CONTRADICTED",
                    f"Temporality mismatch for '{cm.normalized_value}': evidence is '{em0.temporality}', whereas claim states '{claim_temp}'.",
                    evidence_span=span,
                    start_char=s,
                    end_char=e,
                    manual_review_required=True,
                    violation_type="historical_vs_current_conflation",
                )

            if em0.uncertainty or em0.assertion_status == "uncertain" or ev_flags.get("partial_transcript"):
                matched_uncertain = True

            matched_spans.append((s, e, span))

        # Collect spans from any matched meds/vitals/allergies/dosages if no symptoms/conditions matched
        if not matched_spans:
            for m in ev_ie.mentions:
                if m.entity_type in ("medication", "vital", "allergy", "dosage", "unit", "frequency", "duration"):
                    for cm in cl_ie.mentions:
                        if cm.entity_type == m.entity_type and cm.normalized_value == m.normalized_value:
                            matched_spans.append(_clause_for_mention(ev_raw, m))
                            if m.uncertainty or m.assertion_status == "uncertain":
                                matched_uncertain = True

        if not matched_spans:
            return self._result(
                claim_text,
                "NOT_ESTABLISHED",
                "Claim could not be grounded to any matching entity or span in transcript evidence.",
                manual_review_required=True,
                violation_type="missing_evidence",
            )

        best_s, best_e, best_span = matched_spans[0]
        if matched_uncertain or ev_flags.get("partial_transcript"):
            return self._result(
                claim_text,
                "NOT_ESTABLISHED",
                "Evidence span is marked uncertain or partial/inaudible; claim cannot be established with certainty.",
                evidence_span=best_span,
                start_char=best_s,
                end_char=best_e,
                manual_review_required=True,
                violation_type="uncertain_or_partial_evidence",
            )

        return self._result(
            claim_text,
            "SUPPORTED",
            "Claim is corroborated by transcript evidence with matching polarity, temporality, and values.",
            evidence_span=best_span,
            start_char=best_s,
            end_char=best_e,
            manual_review_required=False,
            violation_type=None,
        )
