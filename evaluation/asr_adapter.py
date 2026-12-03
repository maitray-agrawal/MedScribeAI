"""Provider-independent ASR adapter boundary and deterministic safety detectors.

Implements Ticket A4.4/A4.5 clinical ASR intake contracts:
- `ASRAdapter` Protocol/ABC returning structured `ASRResult` outputs.
- `TranscriptQualityDetector`: deterministic safety detectors that FLAG
  (never auto-edit or LLM-rewrite) unexpected Unicode script blocks,
  character/token repetition loops, empty/nearly-empty transcripts, unusually
  long inference latency/RTF, missing or suspicious dosage/unit spans, and
  suspected language/script mismatches.
- `FasterWhisperASRAdapter`: graceful wrapper around `faster_whisper` with an
  injectable `transcriber_fn` for deterministic offline testing.

Safety invariants:
- `raw_transcript` is always preserved verbatim; detectors never rewrite text.
- `confidence` is `None` unless genuine calibrated log-probabilities are
  explicitly provided; confidence scores are never fabricated.
"""

from __future__ import annotations

import math
import re
import time
import unicodedata
from abc import ABC, abstractmethod
from collections import Counter
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any, Callable, Iterable, Sequence

try:
    from evaluation import audit_asr_eval as audit
except ImportError:  # pragma: no cover - direct evaluation/ sys.path imports
    import audit_asr_eval as audit


# ---------------------------------------------------------------------------
# Data contracts
# ---------------------------------------------------------------------------


@dataclass
class ASRTranscribeOptions:
    """Typed options passed to `ASRAdapter.transcribe`."""

    language: str | None = None
    expected_script: str | None = None
    sample_rate: int = 16000
    beam_size: int = 5
    task: str = "transcribe"
    audio_duration_seconds: float | None = None
    expected_dosage_spans: tuple[str, ...] = ()
    extra: dict[str, Any] = field(default_factory=dict)

    @classmethod
    def coerce(cls, options: ASRTranscribeOptions | dict[str, Any] | None) -> ASRTranscribeOptions:
        if options is None:
            return cls()
        if isinstance(options, cls):
            return options
        if isinstance(options, dict):
            known = {
                "language",
                "expected_script",
                "sample_rate",
                "beam_size",
                "task",
                "audio_duration_seconds",
                "expected_dosage_spans",
            }
            kwargs: dict[str, Any] = {k: options[k] for k in known if k in options}
            if "expected_dosage_spans" in kwargs and kwargs["expected_dosage_spans"] is not None:
                kwargs["expected_dosage_spans"] = tuple(str(x) for x in kwargs["expected_dosage_spans"])
            extra = dict(options.get("extra") or {})
            for k, v in options.items():
                if k not in known and k != "extra":
                    extra[k] = v
            kwargs["extra"] = extra
            return cls(**kwargs)
        raise TypeError(f"Unsupported options type: {type(options).__name__}")


@dataclass
class ASRResult:
    """Structured ASR transcription output with provenance and safety metadata."""

    raw_transcript: str
    normalized_transcript: str
    language: str | None
    script: str
    segments: list[dict[str, Any]]
    timestamps: list[dict[str, Any]]
    confidence: float | None
    uncertain_spans: list[dict[str, Any]]
    model_id: str
    model_revision: str | None
    processing_time_ms: float
    warnings: list[str]
    manual_review_required: bool

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


class ASRAdapter(ABC):
    """Provider-independent speech-to-text adapter interface."""

    model_id: str
    model_revision: str | None

    @abstractmethod
    def transcribe(
        self,
        audio_input: str | Path | bytes | Any,
        options: ASRTranscribeOptions | dict[str, Any] | None = None,
    ) -> ASRResult:
        """Transcribe an audio input into an immutable-raw `ASRResult`."""


# ---------------------------------------------------------------------------
# Deterministic quality & clinical safety detectors (FLAG ONLY, NEVER EDIT)
# ---------------------------------------------------------------------------

# Unexpected script blocks observed or guarded against in clinical Indian/English ASR.
_UNEXPECTED_SCRIPT_RANGES: tuple[tuple[str, int, int], ...] = (
    ("Arabic", 0x0600, 0x06FF),
    ("Arabic_Supplement", 0x0750, 0x077F),
    ("Sinhala", 0x0D80, 0x0DFF),
    ("Bengali", 0x0980, 0x09FF),
    ("Gurmukhi", 0x0A00, 0x0A7F),
    ("Gujarati", 0x0A80, 0x0AFF),
    ("Oriya", 0x0B00, 0x0B7F),
    ("Tamil", 0x0B80, 0x0BFF),
    ("Telugu", 0x0C00, 0x0C7F),
    ("Kannada", 0x0C80, 0x0CFF),
    ("Malayalam", 0x0D00, 0x0D7F),
    ("Cyrillic", 0x0400, 0x04FF),
    ("CJK_Unified", 0x4E00, 0x9FFF),
    ("Hangul", 0xAC00, 0xD7AF),
)

# Char repetition: 4+ identical consecutive letters or Devanagari vowel signs/marks.
_CONSECUTIVE_CHAR_REPEAT_RE = re.compile(r"([^\s\d])\1{3,}")
# Spaced short-fragment repetition: e.g. "ू ू ू" or "a a a a"
_SPACED_CHAR_REPEAT_RE = re.compile(r"(?:^|\s)([^\s\d]{1,2})(?:\s+\1){2,}(?=\s|$)")

# Suspicious / corrupted clinical unit or vital formatting patterns from A4.3 audit.
_CORRUPTED_UNIT_TOKENS: tuple[str, ...] = (
    "मैंजी",
    "म्जी",
    "मिल्ली",
    "पर्षेंट",
    "पर्सेन्ट",
)
_HYPHEN_BP_RE = re.compile(r"\b(?:[6-9]\d|1\d{2}|2[0-5]\d)\s*-\s*(?:[3-9]\d|1\d{2})\b")
_SPO2_CORRUPT_RE = re.compile(r"\bsp02\d*%?\b|\b02\d{2}%\b", re.IGNORECASE)
_ZERO_DOSE_RE = re.compile(r"\b0+(?:\.0+)?\s*(?:mg|g|mcg|ml|iu|units?)\b", re.IGNORECASE)
_EXTREME_DOSE_RE = re.compile(r"\b(\d{4,}(?:\.\d+)?)\s*(?:mg|g|mcg|ml)\b", re.IGNORECASE)
_ORPHAN_UNIT_RE = re.compile(
    r"(?:(?<=^)|(?<=\s))(?:mg|mcg|mmhg|bpm)(?=\s|$|[.,;])",
    re.IGNORECASE,
)
_DOSAGE_EXTRACTION_RE = re.compile(
    r"\b\d+(?:\.\d+)?\s*(?:mg|g|mcg|ml|l|iu|units?|tablets?|tabs?|caps?|capsules?)\b",
    re.IGNORECASE,
)

# Hindi copula/negation markers that indicate Hindi interference inside Marathi (`mr`).
_MARATHI_HINDI_INTERFERENCE_RE = re.compile(r"(?<!\S)(?:नहीं|हैं|है)(?!\S)")


def _find_unexpected_scripts(text: str) -> dict[str, dict[str, Any]]:
    """Return unexpected Unicode script blocks present in `text`."""
    found: dict[str, dict[str, Any]] = {}
    for idx, ch in enumerate(text):
        code = ord(ch)
        if ch.isascii() or ch.isspace() or ch.isdigit() or (0x0900 <= code <= 0x097F):
            continue
        matched_block = None
        for block_name, lo, hi in _UNEXPECTED_SCRIPT_RANGES:
            if lo <= code <= hi:
                matched_block = block_name
                break
        if matched_block is None and ch.isalpha():
            matched_block = f"Unicode_{unicodedata.category(ch)}"
        if matched_block is not None:
            entry = found.setdefault(
                matched_block,
                {"block": matched_block, "count": 0, "sample_chars": [], "first_index": idx},
            )
            entry["count"] += 1
            if ch not in entry["sample_chars"] and len(entry["sample_chars"]) < 5:
                entry["sample_chars"].append(ch)
    return found


@dataclass
class QualityDetectionConfig:
    """Thresholds for deterministic `TranscriptQualityDetector` flags."""

    min_non_space_chars: int = 3
    min_tokens_for_long_audio: int = 2
    long_audio_seconds_threshold: float = 2.0
    max_processing_time_ms: float = 30000.0
    max_rtf: float = 6.0
    consecutive_token_repeat_threshold: int = 3
    ngram_repeat_threshold: int = 3
    max_single_token_dominance_ratio: float = 0.55
    min_tokens_for_dominance_check: int = 6
    max_reasonable_dose_mg_like: float = 5000.0
    low_logprob_threshold: float = -1.2


class TranscriptQualityDetector:
    """Deterministic clinical safety and quality detector.

    IMPORTANT: This class only INSPECTS and FLAGS transcripts. It NEVER mutates,
    replaces, or LLM-rewrites `raw_transcript`.
    """

    def __init__(self, config: QualityDetectionConfig | None = None) -> None:
        self.config = config or QualityDetectionConfig()

    def inspect(
        self,
        raw_transcript: str,
        *,
        expected_language: str | None = None,
        expected_script: str | None = None,
        processing_time_ms: float | None = None,
        audio_duration_seconds: float | None = None,
        expected_dosage_spans: Sequence[str] | None = None,
        segments: Sequence[dict[str, Any]] | None = None,
    ) -> dict[str, Any]:
        """Inspect `raw_transcript` and return flags, warnings, and uncertain spans."""
        text = "" if raw_transcript is None else str(raw_transcript)
        warnings: list[str] = []
        uncertain_spans: list[dict[str, Any]] = []
        flags: dict[str, bool] = {
            "unexpected_script": False,
            "repetition_loop": False,
            "empty_or_nearly_empty": False,
            "long_inference": False,
            "suspicious_or_missing_dosage": False,
            "language_or_script_mismatch": False,
        }

        script_profile = audit.detect_script_profile(text)

        # 1. Unexpected Unicode script blocks (e.g., Arabic in Hindi, Sinhala in Marathi)
        unexpected_blocks = _find_unexpected_scripts(text)
        if unexpected_blocks:
            flags["unexpected_script"] = True
            block_summary = ", ".join(
                f"{b['block']} (count={b['count']}, sample={''.join(b['sample_chars'])!r})"
                for b in unexpected_blocks.values()
            )
            warnings.append(f"Unexpected Unicode script detected: {block_summary}")
            for b in unexpected_blocks.values():
                uncertain_spans.append(
                    {
                        "reason": "unexpected_script",
                        "block": b["block"],
                        "text": "".join(b["sample_chars"]),
                        "start_char": b["first_index"],
                    }
                )

        # 2. Excessive character / token repetition loops
        rep_hits = self._detect_repetitions(text)
        if rep_hits:
            flags["repetition_loop"] = True
            for hit in rep_hits:
                warnings.append(f"Repetition loop detected ({hit['kind']}): {hit['span']!r}")
                uncertain_spans.append(
                    {
                        "reason": "repetition_loop",
                        "kind": hit["kind"],
                        "text": hit["span"],
                    }
                )

        # 3. Empty or nearly empty transcript
        non_space = "".join(text.split())
        alpha_num_chars = [
            ch for ch in text if ch.isalnum() or (0x0900 <= ord(ch) <= 0x097F)
        ]
        norm_tokens = audit.normalize_text_fair(text).split()
        is_empty_or_tiny = (
            len(non_space) == 0
            or len(alpha_num_chars) < self.config.min_non_space_chars
            or (
                audio_duration_seconds is not None
                and audio_duration_seconds >= self.config.long_audio_seconds_threshold
                and len(norm_tokens) < self.config.min_tokens_for_long_audio
            )
        )
        if is_empty_or_tiny:
            flags["empty_or_nearly_empty"] = True
            warnings.append(
                f"Empty or nearly empty transcript (chars={len(alpha_num_chars)}, tokens={len(norm_tokens)})"
            )
            uncertain_spans.append(
                {
                    "reason": "empty_or_nearly_empty",
                    "text": text,
                }
            )

        # 4. Unusually long inference latency / RTF
        rtf: float | None = None
        if audio_duration_seconds is not None and audio_duration_seconds > 0 and processing_time_ms is not None:
            rtf = (processing_time_ms / 1000.0) / audio_duration_seconds
        long_ms = (
            processing_time_ms is not None
            and processing_time_ms > self.config.max_processing_time_ms
        )
        long_rtf = rtf is not None and rtf > self.config.max_rtf
        if long_ms or long_rtf:
            flags["long_inference"] = True
            warnings.append(
                f"Unusually long ASR inference (processing_time_ms={processing_time_ms}, rtf={rtf})"
            )

        # 5. Missing or suspicious dosage/unit spans
        dosage_issues = self._detect_dosage_and_vital_anomalies(
            text, expected_dosage_spans=expected_dosage_spans
        )
        if dosage_issues:
            flags["suspicious_or_missing_dosage"] = True
            for issue in dosage_issues:
                warnings.append(issue["message"])
                uncertain_spans.append(
                    {
                        "reason": issue["reason"],
                        "text": issue["span"],
                    }
                )

        # 6. Suspected language/script mismatch
        mismatch_msgs = self._detect_language_script_mismatch(
            text,
            script_profile=script_profile,
            expected_language=expected_language,
            expected_script=expected_script,
            has_unexpected_script=bool(unexpected_blocks),
        )
        if mismatch_msgs:
            flags["language_or_script_mismatch"] = True
            warnings.extend(mismatch_msgs)

        # 7. Optional segment-level low calibrated/raw logprob span surfacing (flag only)
        if segments:
            for seg in segments:
                avg_lp = seg.get("avg_logprob")
                if isinstance(avg_lp, (int, float)) and math.isfinite(avg_lp):
                    if avg_lp < self.config.low_logprob_threshold:
                        seg_text = str(seg.get("text", "")).strip()
                        warnings.append(
                            f"Low segment logprob ({avg_lp:.3f} < {self.config.low_logprob_threshold}): {seg_text!r}"
                        )
                        uncertain_spans.append(
                            {
                                "reason": "low_segment_logprob",
                                "text": seg_text,
                                "avg_logprob": float(avg_lp),
                                "start": seg.get("start"),
                                "end": seg.get("end"),
                            }
                        )

        manual_review_required = any(flags.values())
        return {
            "raw_transcript_preserved": text,
            "script_profile": script_profile,
            "unexpected_scripts": list(unexpected_blocks.values()),
            "flags": flags,
            "warnings": warnings,
            "uncertain_spans": uncertain_spans,
            "manual_review_required": manual_review_required,
            "rtf": rtf,
        }

    def _detect_repetitions(self, text: str) -> list[dict[str, str]]:
        hits: list[dict[str, str]] = []
        seen: set[tuple[str, str]] = set()

        def _add(kind: str, span: str) -> None:
            key = (kind, span)
            if key not in seen:
                seen.add(key)
                hits.append({"kind": kind, "span": span})

        for m in _CONSECUTIVE_CHAR_REPEAT_RE.finditer(text):
            _add("char_repeat", m.group(0))

        for m in _SPACED_CHAR_REPEAT_RE.finditer(text):
            _add("spaced_fragment_repeat", m.group(0).strip())

        raw_tokens = text.split()
        if not raw_tokens:
            return hits

        # Consecutive identical tokens (case-insensitive)
        run_len = 1
        for i in range(1, len(raw_tokens)):
            if raw_tokens[i].lower() == raw_tokens[i - 1].lower():
                run_len += 1
                if run_len == self.config.consecutive_token_repeat_threshold:
                    span = " ".join(raw_tokens[i - run_len + 1 : i + 1])
                    _add("token_repeat", span)
            else:
                run_len = 1

        # Repeated 2-gram or 3-gram loops consecutively
        for n in (2, 3):
            if len(raw_tokens) >= n * self.config.ngram_repeat_threshold:
                i = 0
                while i <= len(raw_tokens) - n:
                    gram = [t.lower() for t in raw_tokens[i : i + n]]
                    reps = 1
                    j = i + n
                    while j <= len(raw_tokens) - n and [t.lower() for t in raw_tokens[j : j + n]] == gram:
                        reps += 1
                        j += n
                    if reps >= self.config.ngram_repeat_threshold:
                        _add("ngram_repeat", " ".join(raw_tokens[i : i + n * reps]))
                        i = j
                    else:
                        i += 1

        # Dominance ratio check across longer transcripts
        if len(raw_tokens) >= self.config.min_tokens_for_dominance_check:
            counts = Counter(t.lower() for t in raw_tokens)
            top_tok, top_count = counts.most_common(1)[0]
            if (top_count / len(raw_tokens)) >= self.config.max_single_token_dominance_ratio:
                _add("token_dominance", f"{top_tok} ({top_count}/{len(raw_tokens)})")

        return hits

    def _detect_dosage_and_vital_anomalies(
        self,
        text: str,
        *,
        expected_dosage_spans: Sequence[str] | None = None,
    ) -> list[dict[str, str]]:
        issues: list[dict[str, str]] = []
        lowered = text.lower()

        for corrupted in _CORRUPTED_UNIT_TOKENS:
            if corrupted in text:
                issues.append(
                    {
                        "reason": "suspicious_corrupted_unit",
                        "span": corrupted,
                        "message": f"Suspicious corrupted clinical unit token {corrupted!r}",
                    }
                )

        for m in _HYPHEN_BP_RE.finditer(text):
            issues.append(
                {
                    "reason": "suspicious_bp_separator",
                    "span": m.group(0),
                    "message": f"Suspicious hyphenated blood-pressure-like value {m.group(0)!r} (expected slash '/')",
                }
            )

        for m in _SPO2_CORRUPT_RE.finditer(text):
            issues.append(
                {
                    "reason": "suspicious_spo2_token",
                    "span": m.group(0),
                    "message": f"Suspicious SpO2 token corruption {m.group(0)!r}",
                }
            )

        for m in _ZERO_DOSE_RE.finditer(text):
            issues.append(
                {
                    "reason": "suspicious_zero_dosage",
                    "span": m.group(0),
                    "message": f"Suspicious zero dosage span {m.group(0)!r}",
                }
            )

        for m in _EXTREME_DOSE_RE.finditer(text):
            try:
                val = float(m.group(1))
            except ValueError:
                continue
            if val > self.config.max_reasonable_dose_mg_like:
                issues.append(
                    {
                        "reason": "suspicious_extreme_dosage",
                        "span": m.group(0),
                        "message": f"Suspiciously high dosage value {m.group(0)!r}",
                    }
                )

        # Orphaned unit (not preceded by a numeric digit token)
        tokens = lowered.split()
        for idx, tok in enumerate(tokens):
            clean_tok = tok.strip(".,;:()")
            if clean_tok in {"mg", "mcg", "mmhg", "bpm"}:
                prev_tok = tokens[idx - 1] if idx > 0 else ""
                if not re.search(r"\d", prev_tok):
                    issues.append(
                        {
                            "reason": "orphaned_clinical_unit",
                            "span": tok,
                            "message": f"Orphaned clinical unit {tok!r} without preceding numeric value",
                        }
                    )

        # Missing expected dosage/unit spans if provided
        if expected_dosage_spans:
            norm_hyp = audit.normalize_text_fair(text)
            found_doses = [
                audit.normalize_text_fair(m.group(0))
                for m in _DOSAGE_EXTRACTION_RE.finditer(norm_hyp)
            ]
            for exp in expected_dosage_spans:
                exp_norm = audit.normalize_text_fair(exp)
                if exp_norm and exp_norm not in norm_hyp and exp_norm not in found_doses:
                    issues.append(
                        {
                            "reason": "missing_expected_dosage",
                            "span": exp,
                            "message": f"Expected dosage/unit span {exp!r} missing from transcript",
                        }
                    )

        return issues

    def _detect_language_script_mismatch(
        self,
        text: str,
        *,
        script_profile: dict[str, Any],
        expected_language: str | None,
        expected_script: str | None,
        has_unexpected_script: bool,
    ) -> list[str]:
        msgs: list[str] = []
        primary = script_profile["primary"]
        counts = script_profile["counts"]

        if has_unexpected_script:
            msgs.append(
                f"Script mismatch: transcript contains unexpected foreign script (primary={primary})"
            )

        if expected_script:
            exp_s = expected_script.strip().lower()
            if exp_s == "latin" and counts["devanagari"] > 0:
                msgs.append(
                    f"Expected Latin script for language={expected_language or 'unknown'}, got Devanagari characters ({counts['devanagari']})"
                )
            elif exp_s == "devanagari" and counts["devanagari"] == 0 and counts["latin"] > 0:
                msgs.append(
                    f"Expected Devanagari script for language={expected_language or 'unknown'}, got Latin-only characters ({counts['latin']})"
                )

        if not expected_language:
            return msgs

        lang = expected_language.strip().lower()
        if lang == "en":
            if counts["devanagari"] > 0:
                msgs.append(
                    f"Language/script mismatch for 'en': found {counts['devanagari']} Devanagari characters"
                )
        elif lang in ("hi", "mr"):
            if counts["devanagari"] == 0 and counts["latin"] > 0:
                msgs.append(
                    f"Language/script mismatch for '{lang}': expected Devanagari script, got Latin-only ({counts['latin']} chars)"
                )
            elif counts["latin"] > counts["devanagari"] and counts["latin"] > 0:
                msgs.append(
                    f"Language/script mismatch for '{lang}': Latin chars ({counts['latin']}) exceed Devanagari chars ({counts['devanagari']})"
                )
            if lang == "mr" and _MARATHI_HINDI_INTERFERENCE_RE.search(text):
                msgs.append(
                    "Suspected Hindi interference in Marathi ('mr'): detected Hindi copula/negation token ('है'/'हैं'/'नहीं')"
                )
        elif lang == "hi-en":
            # In code-switching, flag only if unexpected foreign scripts appear or if
            # caller specified an expected script (handled above).
            pass

        return msgs


# ---------------------------------------------------------------------------
# Faster-Whisper Adapter
# ---------------------------------------------------------------------------


def _extract_genuine_confidence(
    raw_meta: dict[str, Any],
    segments: list[dict[str, Any]],
) -> float | None:
    """Extract confidence ONLY when genuine calibrated probabilities/logprobs exist.

    Never fabricates a confidence score when absent or uncalibrated.
    """
    if raw_meta.get("calibrated_confidence") is not None:
        val = float(raw_meta["calibrated_confidence"])
        if math.isfinite(val) and 0.0 <= val <= 1.0:
            return round(val, 6)

    if raw_meta.get("logprobs_calibrated") is True:
        cal_lp = raw_meta.get("calibrated_avg_logprob")
        if isinstance(cal_lp, (int, float)) and math.isfinite(cal_lp) and cal_lp <= 0.0:
            return round(min(1.0, max(0.0, math.exp(float(cal_lp)))), 6)
        seg_lps = [
            float(s["avg_logprob"])
            for s in segments
            if s.get("logprob_calibrated") is True
            and isinstance(s.get("avg_logprob"), (int, float))
            and math.isfinite(s["avg_logprob"])
            and float(s["avg_logprob"]) <= 0.0
        ]
        if seg_lps:
            mean_lp = sum(seg_lps) / len(seg_lps)
            return round(min(1.0, max(0.0, math.exp(mean_lp))), 6)

    return None


class FasterWhisperASRAdapter(ASRAdapter):
    """ASRAdapter wrapping `faster_whisper` with injectable offline transcriber."""

    def __init__(
        self,
        model_id: str = "Systran/faster-whisper-small",
        *,
        model_revision: str | None = None,
        device: str = "auto",
        compute_type: str = "auto",
        transcriber_fn: Callable[[Any, ASRTranscribeOptions], dict[str, Any]] | None = None,
        detector: TranscriptQualityDetector | None = None,
    ) -> None:
        self.model_id = model_id
        self.model_revision = model_revision
        self.device = device
        self.compute_type = compute_type
        self._transcriber_fn = transcriber_fn
        self._detector = detector or TranscriptQualityDetector()
        self._model: Any = None

    def _resolve_device_and_compute(self) -> tuple[str, str]:
        if self.device != "auto" and self.compute_type != "auto":
            return self.device, self.compute_type
        cuda_ok = False
        try:
            import torch

            cuda_ok = bool(torch.cuda.is_available())
        except Exception:
            cuda_ok = False
        dev = ("cuda" if cuda_ok else "cpu") if self.device == "auto" else self.device
        ctype = ("float16" if dev == "cuda" else "int8") if self.compute_type == "auto" else self.compute_type
        return dev, ctype

    def _ensure_model(self) -> Any:
        if self._model is not None:
            return self._model
        try:
            from faster_whisper import WhisperModel
        except ImportError as exc:
            raise RuntimeError(
                "faster-whisper is not installed in this environment; install faster-whisper or pass transcriber_fn for offline tests."
            ) from exc
        dev, ctype = self._resolve_device_and_compute()
        self._model = WhisperModel(self.model_id, device=dev, compute_type=ctype)
        return self._model

    def _run_backend(
        self, audio_input: Any, opts: ASRTranscribeOptions
    ) -> tuple[dict[str, Any], float]:
        t0 = time.perf_counter()
        if self._transcriber_fn is not None:
            payload = self._transcriber_fn(audio_input, opts)
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            if isinstance(payload, dict) and payload.get("processing_time_ms") is not None:
                elapsed_ms = float(payload["processing_time_ms"])
            return dict(payload), elapsed_ms

        model = self._ensure_model()
        whisper_lang = None if opts.language in (None, "", "hi-en") else opts.language
        segments_iter, info = model.transcribe(
            audio_input,
            language=whisper_lang,
            beam_size=opts.beam_size,
            task=opts.task,
        )
        segments_list: list[dict[str, Any]] = []
        raw_parts: list[str] = []
        for seg in segments_iter:
            seg_text = str(getattr(seg, "text", ""))
            raw_parts.append(seg_text.strip())
            segments_list.append(
                {
                    "start": getattr(seg, "start", None),
                    "end": getattr(seg, "end", None),
                    "text": seg_text,
                    "avg_logprob": getattr(seg, "avg_logprob", None),
                    "no_speech_prob": getattr(seg, "no_speech_prob", None),
                }
            )
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        raw_text = " ".join(part for part in raw_parts if part).strip()
        detected_lang = getattr(info, "language", None) or opts.language
        duration = getattr(info, "duration", None)
        return (
            {
                "raw_transcript": raw_text,
                "language": detected_lang,
                "segments": segments_list,
                "audio_duration_seconds": duration,
            },
            elapsed_ms,
        )

    def transcribe(
        self,
        audio_input: str | Path | bytes | Any,
        options: ASRTranscribeOptions | dict[str, Any] | None = None,
    ) -> ASRResult:
        opts = ASRTranscribeOptions.coerce(options)
        payload, elapsed_ms = self._run_backend(audio_input, opts)

        # Preserve raw_transcript verbatim — NEVER rewrite or alter.
        raw_transcript = str(payload.get("raw_transcript") or payload.get("text") or "")
        normalized_transcript = audit.normalize_text_fair(raw_transcript)

        segments = list(payload.get("segments") or [])
        timestamps = list(
            payload.get("timestamps")
            or [
                {
                    "start": s.get("start"),
                    "end": s.get("end"),
                    "text": s.get("text", ""),
                }
                for s in segments
                if s.get("start") is not None or s.get("end") is not None
            ]
        )

        audio_dur = (
            opts.audio_duration_seconds
            if opts.audio_duration_seconds is not None
            else payload.get("audio_duration_seconds")
        )
        inspection = self._detector.inspect(
            raw_transcript,
            expected_language=opts.language,
            expected_script=opts.expected_script,
            processing_time_ms=elapsed_ms,
            audio_duration_seconds=float(audio_dur) if audio_dur is not None else None,
            expected_dosage_spans=opts.expected_dosage_spans,
            segments=segments,
        )

        confidence = _extract_genuine_confidence(payload, segments)
        model_rev = payload.get("model_revision") or self.model_revision
        out_language = payload.get("language") if payload.get("language") is not None else opts.language

        return ASRResult(
            raw_transcript=raw_transcript,
            normalized_transcript=normalized_transcript,
            language=out_language,
            script=inspection["script_profile"]["primary"],
            segments=segments,
            timestamps=timestamps,
            confidence=confidence,
            uncertain_spans=inspection["uncertain_spans"],
            model_id=self.model_id,
            model_revision=model_rev,
            processing_time_ms=round(elapsed_ms, 3),
            warnings=inspection["warnings"],
            manual_review_required=inspection["manual_review_required"],
        )


__all__ = [
    "ASRAdapter",
    "ASRResult",
    "ASRTranscribeOptions",
    "FasterWhisperASRAdapter",
    "QualityDetectionConfig",
    "TranscriptQualityDetector",
]
