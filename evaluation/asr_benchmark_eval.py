"""Reproducible ASR evaluation utilities for MedScribeAI (Ticket A4).

Computes WER, CER, per-language metrics, speaker/consultation leakage checks,
deterministic medical-entity error rates, negation error rates, and RTF.
Uses standard-library Python only so tests run reproducibly without GPU deps.
"""

from __future__ import annotations

import json
import math
import re
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Iterable

SUPPORTED_LANGUAGES = ("en", "hi", "mr", "hi-en")

MODEL_LANGUAGE_SUPPORT: dict[str, tuple[str, ...]] = {
    "faster_whisper_small": ("en", "hi", "mr", "hi-en"),
    "indic_conformer": ("hi", "mr", "hi-en"),
}


def is_language_supported_by_model(model_key: str, language: str) -> tuple[bool, str | None]:
    """Return (supported, skip_reason) for a (model_key, language) pair."""
    supported = MODEL_LANGUAGE_SUPPORT.get(model_key)
    if supported is None:
        return (False, f"Unknown model_key '{model_key}'")
    if language not in supported:
        return (
            False,
            f"Language '{language}' is not supported by {model_key} (supported: {list(supported)})",
        )
    return (True, None)

REQUIRED_MANIFEST_FIELDS = (
    "sample_id",
    "audio_path",
    "reference_text",
    "language",
    "speaker_id",
    "consultation_id",
    "split",
    "source",
    "license",
    "consent_or_synthetic",
)

# Deterministic clinical entity patterns (medications, dosages, frequencies,
# measurements, common symptoms/allergies) used when explicit annotations are
# not supplied in the manifest.
_DOSAGE_RE = re.compile(
    r"\b\d+(?:\.\d+)?\s*(?:mg|g|mcg|ml|l|iu|units?|tablets?|tabs?|caps?|capsules?|drops?|puffs?)\b",
    re.IGNORECASE,
)
_FREQUENCY_DURATION_RE = re.compile(
    r"\b(?:once\s+daily|twice\s+daily|thrice\s+daily|three\s+times\s+a\s+day|"
    r"every\s+\d+\s+hours?|od|bd|bid|tid|qid|prn|hs|sos|"
    r"for\s+\d+\s+(?:days?|weeks?|months?)|\d+\s+(?:days?|weeks?|din|hafte))\b",
    re.IGNORECASE,
)
_MEASUREMENT_RE = re.compile(
    r"\b(?:\d{2,3}\s*/\s*\d{2,3}\s*(?:mmhg)?|\d{2,3}(?:\.\d+)?\s*(?:°?\s*[cf]|bpm|%|g/dl|mmol/l|kg))\b",
    re.IGNORECASE,
)

# Representative primary-care medication & allergy terms (expandable via manifest)
_CLINICAL_LEXICON = {
    "paracetamol",
    "acetaminophen",
    "ibuprofen",
    "diclofenac",
    "amoxicillin",
    "penicillin",
    "metformin",
    "amlodipine",
    "lisinopril",
    "enalapril",
    "artemether",
    "lumefantrine",
    "coartem",
    "ors",
    "zinc",
    "ferrous",
    "folic",
    "aspirin",
    "warfarin",
    "ciprofloxacin",
    "allopurinol",
    "insulin",
    "fever",
    "bukhar",
    "taap",
    "headache",
    "sir dard",
    "dokadukhi",
    "cough",
    "khansi",
    "khokla",
    "chest pain",
    "diarrhea",
    "vomiting",
    "allergy",
    "allergic",
    "nkda",
    "rash",
    "anaphylaxis",
    "hypertension",
    "diabetes",
    "malaria",
}

# Negation cues across English, Hindi (Latin & Devanagari), and Marathi
_NEGATION_CUES = (
    "negative for",
    "denies",
    "denied",
    "without",
    "no",
    "not",
    "never",
    "none",
    "nahi",
    "nahin",
    "na",
    "नहीं",
    "नाही",
    "नाहीत",
    "बिना",
    "नकार",
)

_NEGATION_CUE_SET = {c.lower() for c in _NEGATION_CUES}
_TWO_WORD_CUES = {tuple(c.lower().split()) for c in _NEGATION_CUES if " " in c}

_PUNCT_RE = re.compile(r"[^\w\s/\.\u0900-\u097F]+", re.UNICODE)


def normalize_text(text: str) -> str:
    """Normalize ASR reference or prediction text consistently across scripts.

    Preserves Devanagari (U+0900-U+097F), Latin alphanumeric tokens, slashes in
    BP/dosages (e.g. 120/80, 80/480mg), and decimal points inside numbers.
    """
    if not text:
        return ""
    text = unicodedata.normalize("NFC", text).lower().strip()
    text = _PUNCT_RE.sub(" ", text)
    # Remove stray leading/trailing dots/slashes not between digits
    tokens = []
    for tok in text.split():
        cleaned = tok.strip("./")
        if cleaned:
            tokens.append(cleaned)
    return " ".join(tokens)


def levenshtein_distance(seq_a: list[str], seq_b: list[str]) -> int:
    """Compute minimum edit distance (substitutions + insertions + deletions)."""
    n, m = len(seq_a), len(seq_b)
    if n == 0:
        return m
    if m == 0:
        return n
    prev = list(range(m + 1))
    for i in range(1, n + 1):
        curr = [i] + [0] * m
        a_item = seq_a[i - 1]
        for j in range(1, m + 1):
            cost = 0 if a_item == seq_b[j - 1] else 1
            curr[j] = min(
                prev[j] + 1,      # deletion
                curr[j - 1] + 1,  # insertion
                prev[j - 1] + cost,  # substitution
            )
        prev = curr
    return prev[m]


def compute_wer(reference: str, hypothesis: str) -> tuple[float | None, int, int]:
    """Return (wer, edit_distance, ref_word_count)."""
    ref_words = normalize_text(reference).split()
    hyp_words = normalize_text(hypothesis).split()
    if not ref_words:
        return (None, len(hyp_words), 0)
    dist = levenshtein_distance(ref_words, hyp_words)
    return (dist / len(ref_words), dist, len(ref_words))


def compute_cer(reference: str, hypothesis: str) -> tuple[float | None, int, int]:
    """Return (cer, edit_distance, ref_char_count) excluding spaces."""
    ref_chars = list(normalize_text(reference).replace(" ", ""))
    hyp_chars = list(normalize_text(hypothesis).replace(" ", ""))
    if not ref_chars:
        return (None, len(hyp_chars), 0)
    dist = levenshtein_distance(ref_chars, hyp_chars)
    return (dist / len(ref_chars), dist, len(ref_chars))


def extract_clinical_entities(text: str, extra_entities: Iterable[str] | None = None) -> list[str]:
    """Extract normalized clinical entities deterministically from text."""
    norm = normalize_text(text)
    found: list[str] = []
    seen: set[str] = set()

    def _add(val: str) -> None:
        v = normalize_text(val)
        if v and v not in seen:
            seen.add(v)
            found.append(v)

    for regex in (_MEASUREMENT_RE, _DOSAGE_RE, _FREQUENCY_DURATION_RE):
        for match in regex.finditer(norm):
            _add(match.group(0))

    for term in sorted(_CLINICAL_LEXICON):
        pattern = re.compile(rf"(?<!\w){re.escape(term)}(?!\w)", re.IGNORECASE)
        if pattern.search(norm):
            _add(term)

    if extra_entities:
        for ent in extra_entities:
            _add(ent)

    return found


def compute_medical_entity_error_rate(
    reference: str,
    hypothesis: str,
    annotated_ref_entities: Iterable[str] | None = None,
) -> tuple[float | None, int, int, list[str]]:
    """Measure missing/corrupted reference clinical entities in hypothesis.

    If `annotated_ref_entities` is provided, those exact entities are checked;
    otherwise deterministic clinical entity extraction is applied to `reference`.
    """
    ref_entities = (
        [normalize_text(e) for e in annotated_ref_entities if normalize_text(e)]
        if annotated_ref_entities is not None
        else extract_clinical_entities(reference)
    )
    if not ref_entities:
        return (None, 0, 0, [])

    hyp_norm = normalize_text(hypothesis)
    missed: list[str] = []
    for ent in ref_entities:
        pattern = re.compile(rf"(?<!\w){re.escape(ent)}(?!\w)", re.IGNORECASE)
        if not pattern.search(hyp_norm):
            missed.append(ent)

    return (len(missed) / len(ref_entities), len(missed), len(ref_entities), missed)


def extract_negated_spans(text: str) -> list[tuple[str, str]]:
    """Extract (negation_cue, +/-2 token clinical scope) pairs.

    Uses a symmetric +/-2 token window around each negation cue so both
    pre-nominal English ('denies chest pain', 'no fever') and post-nominal
    Hindi/Marathi/Hinglish ('बुखार नहीं है', 'ताप नाही आहे', 'bukhar nahi hai')
    negations are captured consistently.
    """
    tokens = normalize_text(text).split()
    pairs: list[tuple[str, str]] = []
    i = 0
    while i < len(tokens):
        matched_len = 0
        cue_str = ""
        if i + 1 < len(tokens) and (tokens[i], tokens[i + 1]) in _TWO_WORD_CUES:
            matched_len = 2
            cue_str = f"{tokens[i]} {tokens[i + 1]}"
        elif tokens[i] in _NEGATION_CUE_SET:
            matched_len = 1
            cue_str = tokens[i]

        if matched_len > 0:
            left = tokens[max(0, i - 2) : i]
            right = tokens[i + matched_len : i + matched_len + 2]
            scope = " ".join(left + right).strip()
            if scope:
                pairs.append((cue_str, scope))
            i += matched_len
        else:
            i += 1
    return pairs


def compute_negation_error_rate(
    reference: str,
    hypothesis: str,
    annotated_negated_terms: Iterable[str] | None = None,
) -> tuple[float | None, int, int, list[str]]:
    """Measure dropped or flipped negations between reference and hypothesis."""
    hyp_norm = normalize_text(hypothesis)
    hyp_neg_spans = extract_negated_spans(hypothesis)

    if annotated_negated_terms is not None:
        targets = [normalize_text(t) for t in annotated_negated_terms if normalize_text(t)]
        if not targets:
            return (None, 0, 0, [])
        errors: list[str] = []
        for term in targets:
            matched_negated = any(
                term in span or any(tok in span for tok in term.split())
                for _, span in hyp_neg_spans
            )
            if not matched_negated:
                errors.append(term)
        return (len(errors) / len(targets), len(errors), len(targets), errors)

    ref_spans = extract_negated_spans(reference)
    if not ref_spans:
        return (None, 0, 0, [])

    errors = []
    for cue, scope in ref_spans:
        scope_words = [w for w in scope.split() if len(w) > 1]
        # Check if any hypothesis negated span preserves at least one content word of the scope
        preserved = False
        for _, h_scope in hyp_neg_spans:
            if scope == h_scope or any(w in h_scope.split() for w in scope_words):
                preserved = True
                break
        if not preserved:
            errors.append(f"{cue} {scope}")

    return (len(errors) / len(ref_spans), len(errors), len(ref_spans), errors)


@dataclass
class ManifestValidationResult:
    eligible_records: list[dict[str, Any]] = field(default_factory=list)
    excluded_records: list[dict[str, str]] = field(default_factory=list)
    leakage_violations: list[str] = field(default_factory=list)
    language_counts: dict[str, int] = field(default_factory=dict)

    @property
    def is_valid_for_benchmark(self) -> bool:
        return len(self.eligible_records) > 0 and len(self.leakage_violations) == 0


def load_jsonl(path: str | Path) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    with Path(path).open("r", encoding="utf-8") as fh:
        for line_no, raw in enumerate(fh, start=1):
            line = raw.strip()
            if not line:
                continue
            try:
                records.append(json.loads(line))
            except json.JSONDecodeError as exc:
                raise ValueError(f"Invalid JSONL at line {line_no} of {path}: {exc}") from exc
    return records


def validate_audio_metadata(record: dict[str, Any], expected_sample_rate: int = 16000) -> list[str]:
    """Validate optional audio metadata fields when present on a manifest row."""
    errors: list[str] = []
    if "sample_rate" in record and record["sample_rate"] is not None:
        try:
            sr = int(record["sample_rate"])
            if sr <= 0 or sr != expected_sample_rate:
                errors.append(f"Expected sample_rate={expected_sample_rate}, got {sr}")
        except (TypeError, ValueError):
            errors.append(f"Invalid sample_rate: {record['sample_rate']}")
    if "audio_duration_seconds" in record and record["audio_duration_seconds"] is not None:
        try:
            dur = float(record["audio_duration_seconds"])
            if dur <= 0:
                errors.append(f"Expected positive audio_duration_seconds, got {dur}")
        except (TypeError, ValueError):
            errors.append(f"Invalid audio_duration_seconds: {record['audio_duration_seconds']}")
    return errors


def validate_held_out_manifest(
    records: list[dict[str, Any]],
    dev_records: list[dict[str, Any]] | None = None,
    allowed_splits: tuple[str, ...] = ("test_held_out", "held_out", "test"),
    expected_sample_rate: int = 16000,
) -> ManifestValidationResult:
    """Validate provenance, consent/synthetic flag, split hygiene, audio metadata, and leakage."""
    result = ManifestValidationResult()
    dev_speakers = {str(r.get("speaker_id", "")).strip() for r in (dev_records or []) if r.get("speaker_id")}
    dev_consultations = {
        str(r.get("consultation_id", "")).strip() for r in (dev_records or []) if r.get("consultation_id")
    }
    dev_texts = {
        normalize_text(str(r.get("reference_text", "")))
        for r in (dev_records or [])
        if r.get("reference_text")
    }
    dev_audio_hashes = {
        str(r.get("audio_sha256", "")).strip() for r in (dev_records or []) if r.get("audio_sha256")
    }
    seen_sample_ids: set[str] = set()
    seen_audio_hashes: set[str] = set()

    for idx, rec in enumerate(records):
        sid = str(rec.get("sample_id") or f"row_{idx}")
        missing = [k for k in REQUIRED_MANIFEST_FIELDS if rec.get(k) in (None, "")]
        if missing:
            result.excluded_records.append({"sample_id": sid, "reason": f"Missing required fields: {missing}"})
            continue

        if sid in seen_sample_ids:
            result.excluded_records.append({"sample_id": sid, "reason": "Duplicate sample_id"})
            continue
        seen_sample_ids.add(sid)

        lang = str(rec["language"]).strip()
        if lang not in SUPPORTED_LANGUAGES:
            result.excluded_records.append({"sample_id": sid, "reason": f"Unsupported language '{lang}'"})
            continue

        consent_flag = str(rec["consent_or_synthetic"]).strip().lower()
        if consent_flag not in ("synthetic", "consented", "true", "yes"):
            result.excluded_records.append({"sample_id": sid, "reason": "Missing synthetic/consent attestation"})
            continue

        split = str(rec["split"]).strip().lower()
        if split not in allowed_splits:
            result.excluded_records.append({"sample_id": sid, "reason": f"Non-held-out split '{split}'"})
            continue

        meta_errors = validate_audio_metadata(rec, expected_sample_rate=expected_sample_rate)
        if meta_errors:
            result.excluded_records.append({"sample_id": sid, "reason": "; ".join(meta_errors)})
            continue

        audio_hash = str(rec.get("audio_sha256") or "").strip()
        if audio_hash:
            if audio_hash in seen_audio_hashes:
                result.excluded_records.append({"sample_id": sid, "reason": f"Duplicate audio_sha256: {audio_hash}"})
                continue
            seen_audio_hashes.add(audio_hash)
            if audio_hash in dev_audio_hashes:
                result.leakage_violations.append(
                    f"Audio leakage on sample {sid}: audio_sha256={audio_hash} in dev split"
                )

        speaker = str(rec["speaker_id"]).strip()
        consult = str(rec["consultation_id"]).strip()
        norm_ref = normalize_text(str(rec["reference_text"]))
        if speaker in dev_speakers:
            result.leakage_violations.append(f"Speaker leakage on sample {sid}: speaker_id={speaker} in dev split")
        if consult in dev_consultations:
            result.leakage_violations.append(
                f"Consultation leakage on sample {sid}: consultation_id={consult} in dev split"
            )
        if norm_ref and norm_ref in dev_texts:
            result.leakage_violations.append(
                f"Transcript leakage on sample {sid}: reference_text duplicates dev split"
            )

        result.eligible_records.append(rec)
        result.language_counts[lang] = result.language_counts.get(lang, 0) + 1

    return result


def percentile(values: list[float], p: float) -> float | None:
    if not values:
        return None
    sorted_vals = sorted(values)
    k = (len(sorted_vals) - 1) * (p / 100.0)
    f = math.floor(k)
    c = math.ceil(k)
    if f == c:
        return sorted_vals[int(k)]
    return sorted_vals[f] * (c - k) + sorted_vals[c] * (k - f)


def aggregate_model_results(sample_results: list[dict[str, Any]]) -> dict[str, Any]:
    """Aggregate per-sample ASR results into overall and per-language metrics."""
    ok_rows = [r for r in sample_results if r.get("status") == "ok"]
    failed_or_skipped = [
        {"sample_id": r.get("sample_id"), "language": r.get("language"), "status": r.get("status"), "reason": r.get("reason")}
        for r in sample_results
        if r.get("status") != "ok"
    ]

    def _summarize(rows: list[dict[str, Any]]) -> dict[str, Any]:
        if not rows:
            return {
                "evaluated_count": 0,
                "wer": None,
                "cer": None,
                "medical_entity_error_rate": None,
                "negation_error_rate": None,
                "total_audio_seconds": 0.0,
                "total_inference_seconds": 0.0,
                "mean_latency_seconds": None,
                "p95_latency_seconds": None,
                "real_time_factor": None,
            }

        wer_edits = sum(r["wer_edits"] for r in rows)
        wer_words = sum(r["wer_ref_words"] for r in rows)
        cer_edits = sum(r["cer_edits"] for r in rows)
        cer_chars = sum(r["cer_ref_chars"] for r in rows)
        ent_errs = sum(r["entity_errors"] for r in rows)
        ent_total = sum(r["entity_total"] for r in rows)
        neg_errs = sum(r["negation_errors"] for r in rows)
        neg_total = sum(r["negation_total"] for r in rows)
        audio_sec = sum(float(r.get("audio_duration_seconds") or 0.0) for r in rows)
        latencies = [float(r["inference_seconds"]) for r in rows if r.get("inference_seconds") is not None]
        inf_sec = sum(latencies)

        return {
            "evaluated_count": len(rows),
            "wer": (wer_edits / wer_words) if wer_words > 0 else None,
            "cer": (cer_edits / cer_chars) if cer_chars > 0 else None,
            "medical_entity_error_rate": (ent_errs / ent_total) if ent_total > 0 else None,
            "medical_entity_counts": {"errors": ent_errs, "total": ent_total},
            "negation_error_rate": (neg_errs / neg_total) if neg_total > 0 else None,
            "negation_counts": {"errors": neg_errs, "total": neg_total},
            "total_audio_seconds": round(audio_sec, 3),
            "total_inference_seconds": round(inf_sec, 3),
            "mean_latency_seconds": round(inf_sec / len(latencies), 4) if latencies else None,
            "p95_latency_seconds": round(percentile(latencies, 95) or 0.0, 4) if latencies else None,
            "real_time_factor": round(inf_sec / audio_sec, 4) if audio_sec > 0 else None,
        }

    per_language = {}
    for lang in SUPPORTED_LANGUAGES:
        lang_rows = [r for r in ok_rows if r.get("language") == lang]
        per_language[lang] = _summarize(lang_rows)

    return {
        "overall": _summarize(ok_rows),
        "per_language": per_language,
        "skipped_or_failed_count": len(failed_or_skipped),
        "skipped_or_failed": failed_or_skipped,
    }


def evaluate_prediction_row(
    record: dict[str, Any],
    prediction_text: str,
    inference_seconds: float,
    audio_duration_seconds: float,
) -> dict[str, Any]:
    """Evaluate a single raw ASR hypothesis against its reference transcript."""
    ref = str(record["reference_text"])
    wer, wer_edits, wer_words = compute_wer(ref, prediction_text)
    cer, cer_edits, cer_chars = compute_cer(ref, prediction_text)
    ent_rate, ent_errs, ent_total, missed_entities = compute_medical_entity_error_rate(
        ref,
        prediction_text,
        annotated_ref_entities=record.get("medical_entities"),
    )
    neg_rate, neg_errs, neg_total, missed_negations = compute_negation_error_rate(
        ref,
        prediction_text,
        annotated_negated_terms=record.get("negated_terms"),
    )
    rtf = (inference_seconds / audio_duration_seconds) if audio_duration_seconds > 0 else None

    return {
        "sample_id": record["sample_id"],
        "language": record["language"],
        "speaker_id": record["speaker_id"],
        "consultation_id": record["consultation_id"],
        "status": "ok",
        "reference_text": ref,
        "prediction_text": prediction_text,
        "wer": wer,
        "wer_edits": wer_edits,
        "wer_ref_words": wer_words,
        "cer": cer,
        "cer_edits": cer_edits,
        "cer_ref_chars": cer_chars,
        "medical_entity_error_rate": ent_rate,
        "entity_errors": ent_errs,
        "entity_total": ent_total,
        "missed_entities": missed_entities,
        "negation_error_rate": neg_rate,
        "negation_errors": neg_errs,
        "negation_total": neg_total,
        "missed_negations": missed_negations,
        "audio_duration_seconds": audio_duration_seconds,
        "inference_seconds": inference_seconds,
        "real_time_factor": rtf,
    }
