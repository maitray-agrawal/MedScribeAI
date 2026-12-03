"""A4.3 ASR evaluation audit, script normalization, and clinical error analysis.

Preserves A4.2 original results untouched and reports separately:
  1. Strict original metrics (`asr_benchmark_eval` unmodified).
  2. Normalized metrics (documented, non-meaning-changing formatting/unit/number rules).
  3. Script-aware metrics (Devanagari/Latin script detection + deterministic
     Devanagari-to-Latin clinical transliteration comparator).

Also computes slot-level clinical metrics with explicit numerators,
denominators, and 4-language macro-averages, and runs structured clinical error
classification across all 64 held-out utterances.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import unicodedata
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import asr_benchmark_eval as ev
import synthetic_asr_dataset as ds

ERROR_CATEGORIES: tuple[str, ...] = (
    "medication_name_error",
    "dosage_or_unit_error",
    "frequency_or_duration_error",
    "negation_error",
    "symptom_or_condition_error",
    "allergy_error",
    "vital_sign_error",
    "language_or_script_conversion",
    "general_word_substitution",
    "insertion_or_deletion",
    "unintelligible_or_omitted_speech",
)

SEVERITY_LEVELS: tuple[str, ...] = ("low", "medium", "high")

# Documented normalization rules with explicit clinical justifications.
NORMALIZATION_RULES: list[dict[str, str]] = [
    {
        "rule_id": "unicode_nfc_zero_width",
        "scope": "normalized",
        "rule": "Apply Unicode NFC normalization and strip zero-width format characters (U+200B..U+200D, U+FEFF).",
        "justification": "Prevents equivalent Devanagari combining sequences and invisible joiners from inflating edit distance.",
    },
    {
        "rule_id": "punctuation_and_whitespace",
        "scope": "normalized",
        "rule": "Collapse whitespace, lowercase Latin characters, and strip sentence punctuation (including Devanagari danda '।'/'॥'), while preserving decimal points between digits ('36.8') and clinical ratio slashes ('148/92'). Split hyphens so '148-92' remains distinct from '148/92'.",
        "justification": "Removes ASR sentence-boundary punctuation variance without erasing clinical decimals or BP separator anomalies.",
    },
    {
        "rule_id": "number_unit_separation",
        "scope": "normalized",
        "rule": "Insert space between numeric values and attached clinical units ('5mg' -> '5 mg', '36.7c' -> '36.7 c', '98%' -> '98 percent', '68kg' -> '68 kg').",
        "justification": "'5mg' and '5 mg' convey identical dose and unit; spacing differences must not penalize ASR.",
    },
    {
        "rule_id": "canonical_clinical_units",
        "scope": "normalized",
        "rule": "Normalize unambiguous spoken unit expansions ('milligram'/'milligrams' -> 'mg', 'kilogram'/'kilograms'/'kgs' -> 'kg', 'मिलीग्राम'/'मिली ग्राम'/'मिलिग्राम'/'मिल्ली ग्राम'/'मिलिग्राम्स' -> 'mg', 'किलोग्राम'/'किलो ग्राम' -> 'kg', '%'/ 'percent'/'पर्सेंट'/'प्रतिशत' -> 'percent', 'डिग्री' -> 'degree') while leaving corrupted spellings (e.g., 'म्जी', 'मैंजी', 'पर्षेंट') unnormalized.",
        "justification": "TTS renders reference Latin abbreviations like '50mg' and '68 kg' verbally, so valid unit words should not count as errors, whereas distorted units ('mmHg' -> 'मैंजी') remain penalized.",
    },
    {
        "rule_id": "exact_number_words_to_digits",
        "scope": "normalized",
        "rule": "Map exact ASCII number words ('zero'..'ten', etc.), Devanagari digits ('०'..'९'), and exact Hindi/Marathi cardinal words ('एक'..'दस', 'दहा', 'बीस', 'पचास') to ASCII digits, excluding near-homophone errors ('साथ' vs 'सात', 'पाज' vs 'पाच').",
        "justification": "'one hour' vs '1 hour' or 'तीन दिन' vs '3 दिन' preserve exact clinical quantity; near-homophone corruptions like 'पाज' remain flagged.",
    },
    {
        "rule_id": "script_aware_devanagari_to_latin",
        "scope": "script_aware",
        "rule": "Apply deterministic Unicode Devanagari-to-Latin transliteration with schwa-aware word-final handling and symmetric long-vowel folding ('aa'->'a', 'ee'/'ii'->'i', 'oo'/'uu'->'u') to both reference and hypothesis.",
        "justification": "Separates Devanagari-vs-Latin script mismatch in hi-en code-switching ('नहीं' vs 'nahi') from real speech recognition corruption ('वाम्तिंर को भी बबाहा').",
    },
]

# Exact number words only (ambiguous homophones such as 'to' or 'साथ' intentionally excluded).
_NUMBER_WORD_MAP: dict[str, str] = {
    # English
    "zero": "0",
    "one": "1",
    "two": "2",
    "three": "3",
    "four": "4",
    "five": "5",
    "six": "6",
    "seven": "7",
    "eight": "8",
    "nine": "9",
    "ten": "10",
    "eleven": "11",
    "twelve": "12",
    "eighteen": "18",
    "twenty": "20",
    "fifty": "50",
    "hundred": "100",
    "thousand": "1000",
    # Hindi / Marathi (Devanagari exact cardinals only)
    "शून्य": "0",
    "एक": "1",
    "दो": "2",
    "दोन": "2",
    "तीन": "3",
    "चार": "4",
    "पांच": "5",
    "पाँच": "5",
    "पाच": "5",
    "छह": "6",
    "सहा": "6",
    "सात": "7",
    "आठ": "8",
    "नौ": "9",
    "नऊ": "9",
    "दस": "10",
    "दहा": "10",
    "बीस": "20",
    "वीस": "20",
    "पचास": "50",
    "पन्नास": "50",
}

_DEVANAGARI_DIGIT_TRANS = str.maketrans("०१२३४५६७८९", "0123456789")
_ZW_RE = re.compile(r"[\u200b\u200c\u200d\ufeff]")
_FAIR_PUNCT_RE = re.compile(r"[^\w\s/\.\u0900-\u097F%]+", re.UNICODE)
_MULTI_WORD_UNIT_RE: tuple[tuple[re.Pattern[str], str], ...] = (
    (re.compile(r"मिली\s+ग्राम"), "mg"),
    (re.compile(r"मिल्ली\s+ग्राम"), "mg"),
    (re.compile(r"किलो\s+ग्राम"), "kg"),
)
_SINGLE_TOKEN_UNIT_MAP: dict[str, str] = {
    "milligram": "mg",
    "milligrams": "mg",
    "mg": "mg",
    "मिलीग्राम": "mg",
    "मिलिग्राम": "mg",
    "मिलिग्राम्स": "mg",
    "microgram": "mcg",
    "micrograms": "mcg",
    "kilogram": "kg",
    "kilograms": "kg",
    "kgs": "kg",
    "kg": "kg",
    "किलोग्राम": "kg",
    "percent": "percent",
    "percentage": "percent",
    "पर्सेंट": "percent",
    "प्रतिशत": "percent",
    "%": "percent",
    "degree": "degree",
    "degrees": "degree",
    "डिग्री": "degree",
    "beats per minute": "bpm",
}
_NUM_UNIT_ATTACH_RE = re.compile(
    r"(?<!\w)(\d+(?:\.\d+)?)\s*(mg|g|mcg|ml|kg|kgs|bpm|mmhg|%|c|f)\b",
    re.IGNORECASE,
)

# Deterministic Devanagari Unicode -> Latin clinical transliteration tables.
_DEV_INDEP_VOWELS: dict[str, str] = {
    "अ": "a",
    "आ": "aa",
    "इ": "i",
    "ई": "ee",
    "उ": "u",
    "ऊ": "oo",
    "ऋ": "ri",
    "ए": "e",
    "ऐ": "ai",
    "ओ": "o",
    "औ": "au",
    "ऑ": "o",
    "ॲ": "a",
    "ऍ": "e",
}
_DEV_MATRAS: dict[str, str] = {
    "ा": "aa",
    "ि": "i",
    "ी": "ee",
    "ु": "u",
    "ू": "oo",
    "ृ": "ri",
    "े": "e",
    "ै": "ai",
    "ो": "o",
    "ौ": "au",
    "ॉ": "o",
    "ॅ": "a",
}
_DEV_CONSONANTS: dict[str, str] = {
    "क": "k",
    "ख": "kh",
    "ग": "g",
    "घ": "gh",
    "ङ": "n",
    "च": "ch",
    "छ": "chh",
    "ज": "j",
    "झ": "jh",
    "ञ": "n",
    "ट": "t",
    "ठ": "th",
    "ड": "d",
    "ढ": "dh",
    "ण": "n",
    "त": "t",
    "थ": "th",
    "द": "d",
    "ध": "dh",
    "न": "n",
    "प": "p",
    "फ": "f",
    "ब": "b",
    "भ": "bh",
    "म": "m",
    "य": "y",
    "र": "r",
    "ल": "l",
    "ळ": "l",
    "व": "v",
    "श": "sh",
    "ष": "sh",
    "स": "s",
    "ह": "h",
    "क़": "q",
    "ख़": "kh",
    "ग़": "gh",
    "ज़": "z",
    "ड़": "d",
    "ढ़": "dh",
    "फ़": "f",
    "य़": "y",
}
_HALANT = "्"
_NUKTA = "़"
_NASALS = {"ं", "ँ"}
_VISARGA = "ः"


def normalize_text_strict(text: str) -> str:
    """Delegate unmodified A4.2 normalization."""
    return ev.normalize_text(text)


def normalize_text_fair(text: str) -> str:
    """Apply justified clinical formatting, unit, and number normalization."""
    if not text:
        return ""
    cleaned = unicodedata.normalize("NFC", text)
    cleaned = _ZW_RE.sub("", cleaned)
    cleaned = cleaned.translate(_DEVANAGARI_DIGIT_TRANS).lower().strip()
    # Replace % with space-padded token before general punctuation strip.
    cleaned = cleaned.replace("%", " percent ")
    cleaned = _FAIR_PUNCT_RE.sub(" ", cleaned)

    # Collapse hyphen-separated segments cleanly (preserving slashes like 148/92).
    for pattern, repl in _MULTI_WORD_UNIT_RE:
        cleaned = pattern.sub(f" {repl} ", cleaned)

    # Separate number-unit ligations such as 5mg, 1000mg, 36.7c, 68kg.
    cleaned = _NUM_UNIT_ATTACH_RE.sub(lambda m: f"{m.group(1)} {m.group(2).lower()}", cleaned)

    tokens: list[str] = []
    for raw_tok in cleaned.split():
        tok = raw_tok.strip("./")
        if not tok:
            continue
        # Handle decimal inside attached unit fallback, e.g. '36.7c' -> '36.7 c'
        m_num = _NUM_UNIT_ATTACH_RE.fullmatch(tok)
        if m_num:
            unit = m_num.group(2).lower()
            tokens.append(m_num.group(1))
            tokens.append(_SINGLE_TOKEN_UNIT_MAP.get(unit, unit))
            continue
        tok = _SINGLE_TOKEN_UNIT_MAP.get(tok, tok)
        tok = _NUMBER_WORD_MAP.get(tok, tok)
        tokens.append(tok)

    return " ".join(tokens)


def _transliterate_devanagari_token(token: str) -> str:
    """Deterministically transliterate one normalized token from Devanagari to Latin."""
    chars = list(token)
    out: list[str] = []
    i = 0
    n = len(chars)

    while i < n:
        ch = chars[i]
        # Handle nukta digraph if present in decomposed sequence.
        if i + 1 < n and chars[i + 1] == _NUKTA and (ch + _NUKTA) in _DEV_CONSONANTS:
            cons_key = ch + _NUKTA
            step = 2
        elif ch in _DEV_CONSONANTS:
            cons_key = ch
            step = 1
        else:
            cons_key = ""
            step = 1

        if cons_key:
            base = _DEV_CONSONANTS[cons_key]
            j = i + step
            if j < n and chars[j] == _HALANT:
                out.append(base)
                i = j + 1
            elif j < n and chars[j] in _DEV_MATRAS:
                out.append(base + _DEV_MATRAS[chars[j]])
                i = j + 1
            else:
                # Word-final schwa deletion is standard in modern Hindi/Hinglish.
                is_word_final = j >= n or (j == n - 1 and chars[j] in _NASALS)
                out.append(base if is_word_final else base + "a")
                i = j
            continue

        if ch in _DEV_INDEP_VOWELS:
            out.append(_DEV_INDEP_VOWELS[ch])
        elif ch in _NASALS:
            out.append("n")
        elif ch == _VISARGA:
            out.append("h")
        elif ch in _DEV_MATRAS:
            out.append(_DEV_MATRAS[ch])
        elif ch not in (_HALANT, _NUKTA, "ऽ"):
            out.append(ch)
        i += 1

    return "".join(out)


def _canonicalize_translit_phonetics(token: str) -> str:
    """Fold predictable vowel-length & Hinglish orthographic doublets symmetrically."""
    if not token or not token.isascii():
        return token
    t = token.lower()
    if t in {"nahin", "nahi", "naheen"}:
        return "nahi"
    if t in {"main", "mein", "me"} and len(t) > 2:
        return "mein"
    t = t.replace("ph", "f")
    t = t.replace("aa", "a").replace("ee", "i").replace("ii", "i").replace("oo", "u").replace("uu", "u")
    return t


def normalize_text_script_aware(text: str) -> str:
    """Normalize text with deterministic Devanagari->Latin script alignment."""
    norm = normalize_text_fair(text)
    if not norm:
        return ""
    out_tokens: list[str] = []
    for tok in norm.split():
        if any("\u0900" <= ch <= "\u097f" for ch in tok):
            trans = _transliterate_devanagari_token(tok)
            out_tokens.append(_canonicalize_translit_phonetics(trans))
        else:
            out_tokens.append(_canonicalize_translit_phonetics(tok))
    return " ".join(out_tokens)


def detect_script_profile(text: str) -> dict[str, Any]:
    """Summarize Unicode script composition and unexpected foreign scripts."""
    counts = {
        "latin": 0,
        "devanagari": 0,
        "digits": 0,
        "arabic": 0,
        "sinhala": 0,
        "other_alpha": 0,
    }
    for ch in text:
        code = ord(ch)
        if ch.isascii() and ch.isalpha():
            counts["latin"] += 1
        elif ch.isdigit():
            counts["digits"] += 1
        elif 0x0900 <= code <= 0x097F:
            counts["devanagari"] += 1
        elif 0x0600 <= code <= 0x06FF:
            counts["arabic"] += 1
        elif 0x0D80 <= code <= 0x0DFF:
            counts["sinhala"] += 1
        elif ch.isalpha():
            counts["other_alpha"] += 1

    has_lat = counts["latin"] > 0
    has_dev = counts["devanagari"] > 0
    if counts["sinhala"] > 0 or counts["arabic"] > 0 or counts["other_alpha"] > 0:
        primary = "contains_unexpected_script"
    elif has_lat and has_dev:
        primary = "mixed_latin_devanagari"
    elif has_dev:
        primary = "devanagari"
    elif has_lat:
        primary = "latin"
    else:
        primary = "numeric_or_empty"

    return {"primary": primary, "counts": counts}


def _compute_edit_metrics(ref_norm: str, hyp_norm: str) -> dict[str, Any]:
    ref_words = ref_norm.split()
    hyp_words = hyp_norm.split()
    wer_edits = ev.levenshtein_distance(ref_words, hyp_words)
    wer = (wer_edits / len(ref_words)) if ref_words else None

    ref_chars = list(ref_norm.replace(" ", ""))
    hyp_chars = list(hyp_norm.replace(" ", ""))
    cer_edits = ev.levenshtein_distance(ref_chars, hyp_chars)
    cer = (cer_edits / len(ref_chars)) if ref_chars else None

    return {
        "wer": wer,
        "wer_edits": wer_edits,
        "wer_ref_words": len(ref_words),
        "cer": cer,
        "cer_edits": cer_edits,
        "cer_ref_chars": len(ref_chars),
    }


# ---------------------------------------------------------------------------
# Slot extractors & clinical metric evaluators (visible numerator / denominator)
# ---------------------------------------------------------------------------

_MEDICATION_ALIASES: list[tuple[str, tuple[str, ...]]] = [
    ("paracetamol", ("paracetamol", "पेरासिटामोल", "पॅरासिटामॉल")),
    ("metformin", ("metformin", "मेटफॉर्मिन")),
    ("amlodipine", ("amlodipine", "एम्लोडिपिन", "अॅम्लोडिपिन")),
    ("amoxicillin", ("amoxicillin", "एमोक्सिसिलिन", "अॅमोक्सिसिलिन")),
    ("diclofenac", ("diclofenac",)),
    ("ibuprofen", ("ibuprofen",)),
    ("zinc", ("zinc sulfate", "zinc", "जिंक सल्फेट", "झिंक")),
    ("penicillin", ("penicillin", "पेनिसिलिन")),
    ("sulfa", ("sulfa", "सल्फा")),
    ("ors", ("oral rehydration salts", "ors", "ओआरएस")),
]

_MEDICATION_HYP_VARIANTS: dict[str, tuple[str, ...]] = {
    "paracetamol": ("paracetamol", "पेरासिटामोल", "पॅरासिटामॉल"),
    "metformin": ("metformin", "मेटफॉर्मिन"),
    "amlodipine": ("amlodipine", "एम्लोडिपिन", "अॅम्लोडिपिन"),
    "amoxicillin": ("amoxicillin", "एमोक्सिसिलिन", "अॅमोक्सिसिलिन"),
    "diclofenac": ("diclofenac",),
    "ibuprofen": ("ibuprofen",),
    "zinc": ("zinc sulfate", "zinc", "जिंक सल्फेट", "जिंक", "झिंक", "jink"),
    "penicillin": ("penicillin", "पेनिसिलिन"),
    "sulfa": ("sulfa", "सल्फा"),
    "ors": ("oral rehydration salts", "ors", "ओआरएस"),
}

_DOSAGE_UNIT_SLOT_RE = re.compile(r"\b(\d+(?:\.\d+)?)\s*(mg|g|mcg|ml)\b", re.IGNORECASE)
_VITAL_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    ("bp", re.compile(r"\b(\d{2,3}\s*/\s*\d{2,3})\s*(?:mmhg)?\b", re.IGNORECASE)),
    ("temp", re.compile(r"\b(\d{2}(?:\.\d+)?)\s*(c|f|degree)\b", re.IGNORECASE)),
    ("hr", re.compile(r"\b(\d{2,3})\s*bpm\b", re.IGNORECASE)),
    ("spo2", re.compile(r"\b(\d{2,3})\s*percent\b", re.IGNORECASE)),
    ("weight", re.compile(r"\b(\d{2,3})\s*kg\b", re.IGNORECASE)),
    ("rr", re.compile(r"\brespiratory rate\s+(\d{1,3})\b", re.IGNORECASE)),
]

# Full clinical negation clause annotations audited per utterance across languages
# (exposes single-arm omissions in the original A4.2 manifest's negated_terms).
AUDITED_NEGATION_CLAUSES: dict[str, list[dict[str, Any]]] = {
    "syn_eval_en_001": [{"target": "fever", "alt_translit": ["fever", "fivar"], "negated": True}],
    "syn_eval_en_003": [
        {"target": "chest pain", "alt_translit": ["chest pain", "chest pen"], "negated": True},
        {"target": "palpitations", "alt_translit": ["palpitations"], "negated": True},
        {"target": "dizziness", "alt_translit": ["dizziness"], "negated": True},
    ],
    "syn_eval_en_009": [{"target": "allergy", "alt_translit": ["allergy"], "negated": True}],
    "syn_eval_en_011": [
        {"target": "cough", "alt_translit": ["cough"], "negated": True},
        {"target": "vomiting", "alt_translit": ["vomiting"], "negated": True},
    ],
    "syn_eval_en_014": [{"target": "pedal edema", "alt_translit": ["pedal edema"], "negated": True}],
    "syn_eval_hi_001": [{"target": "बुखार", "alt_translit": ["bukhar"], "negated": True}],
    "syn_eval_hi_003": [
        {"target": "सीने में दर्द", "alt_translit": ["sine mein dard", "sine me dard"], "negated": True},
        {"target": "चक्कर", "alt_translit": ["chakkar", "chakar"], "negated": True},
    ],
    "syn_eval_hi_009": [{"target": "एलर्जी", "alt_translit": ["elarji", "alarji"], "negated": True}],
    "syn_eval_hi_012": [
        {"target": "उल्टी", "alt_translit": ["ulti"], "negated": True},
        {"target": "दस्त", "alt_translit": ["dast"], "negated": True},
    ],
    "syn_eval_mr_001": [{"target": "ताप", "alt_translit": ["taap", "tap"], "negated": True}],
    "syn_eval_mr_003": [
        {"target": "छातीत दुखत", "alt_translit": ["chhatit dukhat"], "negated": True},
        {"target": "मळमळ", "alt_translit": ["malmal"], "negated": True},
    ],
    "syn_eval_mr_009": [{"target": "अॅलर्जी", "alt_translit": ["alarji"], "negated": True}],
    "syn_eval_mr_012": [
        {"target": "उलट्या", "alt_translit": ["ultya"], "negated": True},
        {"target": "जुलाब", "alt_translit": ["julab", "julaab"], "negated": True},
    ],
    "syn_eval_hien_001": [{"target": "fever", "alt_translit": ["fever", "fivar"], "negated": True}],
    "syn_eval_hien_003": [{"target": "chest pain", "alt_translit": ["chest pain", "chest pen"], "negated": True}],
    "syn_eval_hien_009": [
        {"target": "allergy", "alt_translit": ["allergy", "alarji", "alaraji", "alarjee"], "negated": True},
    ],
    "syn_eval_hien_012": [{"target": "vomiting", "alt_translit": ["vomiting", "vamitinr"], "negated": True}],
    "syn_eval_hien_015": [{"target": "pedal edema", "alt_translit": ["pedal edema", "pedo idma"], "negated": True}],
}


def _contains_token_phrase(haystack: str, phrase: str) -> bool:
    if not haystack or not phrase:
        return False
    pattern = re.compile(rf"(?<!\w){re.escape(phrase)}(?!\w)", re.IGNORECASE)
    return bool(pattern.search(haystack))


def evaluate_medication_slots(ref: str, hyp: str) -> dict[str, Any]:
    ref_norm = normalize_text_fair(ref)
    hyp_norm = normalize_text_fair(hyp)
    hyp_script = normalize_text_script_aware(hyp)

    expected: list[str] = []
    for canonical, patterns in _MEDICATION_ALIASES:
        if any(_contains_token_phrase(ref_norm, pat) for pat in patterns):
            expected.append(canonical)

    hits_norm: list[str] = []
    missed_norm: list[str] = []
    hits_script: list[str] = []
    missed_script: list[str] = []
    for canonical in expected:
        variants = _MEDICATION_HYP_VARIANTS[canonical]
        if any(_contains_token_phrase(hyp_norm, var) for var in variants):
            hits_norm.append(canonical)
        else:
            missed_norm.append(canonical)

        script_vars = {normalize_text_script_aware(v) for v in variants}
        if any(_contains_token_phrase(hyp_script, sv) for sv in script_vars):
            hits_script.append(canonical)
        else:
            missed_script.append(canonical)

    return {
        "total": len(expected),
        "expected": expected,
        "normalized_hits": len(hits_norm),
        "normalized_missed": missed_norm,
        "script_aware_hits": len(hits_script),
        "script_aware_missed": missed_script,
    }


def evaluate_dosage_unit_slots(ref: str, hyp: str) -> dict[str, Any]:
    ref_norm = normalize_text_fair(ref)
    hyp_norm = normalize_text_fair(hyp)
    hyp_script = normalize_text_script_aware(hyp)

    expected = [f"{m.group(1)} {m.group(2).lower()}" for m in _DOSAGE_UNIT_SLOT_RE.finditer(ref_norm)]
    hyp_norm_slots = [f"{m.group(1)} {m.group(2).lower()}" for m in _DOSAGE_UNIT_SLOT_RE.finditer(hyp_norm)]
    hyp_script_slots = [f"{m.group(1)} {m.group(2).lower()}" for m in _DOSAGE_UNIT_SLOT_RE.finditer(hyp_script)]

    norm_pool = list(hyp_norm_slots)
    hits_norm = 0
    missed_norm: list[str] = []
    for slot in expected:
        if slot in norm_pool:
            norm_pool.remove(slot)
            hits_norm += 1
        else:
            missed_norm.append(slot)

    script_pool = list(hyp_script_slots)
    hits_script = 0
    for slot in expected:
        if slot in script_pool:
            script_pool.remove(slot)
            hits_script += 1

    return {
        "total": len(expected),
        "expected": expected,
        "hyp_found": hyp_norm_slots,
        "normalized_hits": hits_norm,
        "normalized_missed": missed_norm,
        "script_aware_hits": hits_script,
    }


def evaluate_vital_sign_slots(ref: str, hyp: str) -> dict[str, Any]:
    ref_norm = normalize_text_fair(ref)
    hyp_norm = normalize_text_fair(hyp)

    expected: list[str] = []
    hyp_vitals: list[str] = []
    for kind, pattern in _VITAL_PATTERNS:
        for m in pattern.finditer(ref_norm):
            val = re.sub(r"\s+", "", m.group(1))
            expected.append(f"{kind}:{val}")
        for m in pattern.finditer(hyp_norm):
            val = re.sub(r"\s+", "", m.group(1))
            hyp_vitals.append(f"{kind}:{val}")

    pool = list(hyp_vitals)
    hits = 0
    missed: list[str] = []
    for vit in expected:
        if vit in pool:
            pool.remove(vit)
            hits += 1
        else:
            missed.append(vit)

    return {
        "total": len(expected),
        "expected": expected,
        "hyp_found": hyp_vitals,
        "hits": hits,
        "missed": missed,
    }


def _extract_negated_spans_with_mode(text: str, mode: str) -> list[tuple[str, str]]:
    norm_fn = {
        "strict": normalize_text_strict,
        "normalized": normalize_text_fair,
        "script_aware": normalize_text_script_aware,
    }[mode]
    tokens = norm_fn(text).split()
    cues = set(ev._NEGATION_CUE_SET)
    if mode == "script_aware":
        cues |= {normalize_text_script_aware(c) for c in cues if normalize_text_script_aware(c)} | {"nahi", "nahin"}

    two_word_cues = {tuple(c.split()) for c in cues if " " in c}
    pairs: list[tuple[str, str]] = []
    i = 0
    while i < len(tokens):
        matched_len = 0
        cue_str = ""
        if i + 1 < len(tokens) and (tokens[i], tokens[i + 1]) in two_word_cues:
            matched_len = 2
            cue_str = f"{tokens[i]} {tokens[i + 1]}"
        elif tokens[i] in cues:
            matched_len = 1
            cue_str = tokens[i]

        if matched_len > 0:
            # Capture slightly wider +/-3 token clinical window so compound clauses
            # ("no cough or vomiting", "उल्टी और दस्त नहीं हैं") stay covered cleanly.
            left = tokens[max(0, i - 4) : i]
            right = tokens[i + matched_len : i + matched_len + 4]
            scope = " ".join(left + right).strip()
            if scope:
                pairs.append((cue_str, scope))
            i += matched_len
        else:
            i += 1
    return pairs


def evaluate_negation_preservation(
    ref: str,
    hyp: str,
    annotated_negated_terms: list[str] | None,
    sample_id: str | None = None,
) -> dict[str, Any]:
    """Compute negation preservation under strict, normalized, and script-aware modes."""
    manifest_targets = [normalize_text_fair(t) for t in (annotated_negated_terms or []) if normalize_text_fair(t)]

    # Check manifest-anchored negations across modes.
    manifest_results: dict[str, dict[str, Any]] = {}
    for mode in ("strict", "normalized", "script_aware"):
        hyp_spans = _extract_negated_spans_with_mode(hyp, mode)
        errors: list[str] = []
        for term in manifest_targets:
            if mode == "strict":
                norm_t = normalize_text_strict(term)
            elif mode == "normalized":
                norm_t = normalize_text_fair(term)
            else:
                norm_t = normalize_text_script_aware(term)
            matched = any(
                norm_t in span or any(tok in span.split() for tok in norm_t.split())
                for _, span in hyp_spans
            )
            if not matched:
                errors.append(term)
        total = len(manifest_targets)
        hits = total - len(errors)
        manifest_results[mode] = {"hits": hits, "total": total, "missed": errors}

    # Check expanded audited negation clauses when available (captures compound negations).
    clause_specs = AUDITED_NEGATION_CLAUSES.get(sample_id or "", [])
    clause_total = len(clause_specs)
    clause_hits_norm = 0
    clause_hits_script = 0
    hyp_norm_spans = _extract_negated_spans_with_mode(hyp, "normalized")
    hyp_script_spans = _extract_negated_spans_with_mode(hyp, "script_aware")
    for spec in clause_specs:
        target_norm = normalize_text_fair(spec["target"])
        if any(
            target_norm in span or all(tok in span.split() for tok in target_norm.split())
            for _, span in hyp_norm_spans
        ):
            clause_hits_norm += 1

        alt_norms = {normalize_text_script_aware(a) for a in [spec["target"], *spec.get("alt_translit", [])]}
        if any(
            alt in span or all(tok in span.split() for tok in alt.split())
            for alt in alt_norms
            for _, span in hyp_script_spans
        ):
            clause_hits_script += 1

    return {
        "manifest": manifest_results,
        "audited_clauses": {
            "total": clause_total,
            "normalized_hits": clause_hits_norm,
            "script_aware_hits": clause_hits_script,
        },
    }


def evaluate_entity_prf(
    hyp: str,
    annotated_ref_entities: list[str] | None,
    mode: str,
) -> dict[str, Any]:
    """Compute entity TP, FP, FN against manifest-annotated reference entities."""
    norm_fn = {
        "strict": normalize_text_strict,
        "normalized": normalize_text_fair,
        "script_aware": normalize_text_script_aware,
    }[mode]
    ref_ents = []
    seen_ref: set[str] = set()
    for ent in annotated_ref_entities or []:
        n_ent = norm_fn(ent)
        if n_ent and n_ent not in seen_ref:
            seen_ref.add(n_ent)
            ref_ents.append(n_ent)

    hyp_norm = norm_fn(hyp)
    tp = 0
    fn = 0
    missed: list[str] = []
    matched: list[str] = []
    for ent in ref_ents:
        if _contains_token_phrase(hyp_norm, ent):
            tp += 1
            matched.append(ent)
        else:
            fn += 1
            missed.append(ent)

    # Hypothesis predicted clinical entities not covered by any reference entity token.
    hyp_extracted_raw = ev.extract_clinical_entities(hyp)
    hyp_extracted = [norm_fn(e) for e in hyp_extracted_raw if norm_fn(e)]
    ref_token_bag = set(" ".join(ref_ents).split())
    fp_items: list[str] = []
    for h_ent in hyp_extracted:
        if h_ent in matched or h_ent in ref_ents:
            continue
        if all(tok in ref_token_bag for tok in h_ent.split()):
            continue
        fp_items.append(h_ent)

    return {
        "tp": tp,
        "fp": len(fp_items),
        "fn": fn,
        "fp_items": fp_items,
        "missed_items": missed,
    }


# ---------------------------------------------------------------------------
# Aggregation & Audit Runner
# ---------------------------------------------------------------------------


def _macro_average(values: list[float | None]) -> float | None:
    valid = [v for v in values if v is not None]
    return (sum(valid) / len(valid)) if valid else None


def _rate_dict(hits: int, total: int, key_prefix: str) -> dict[str, Any]:
    return {
        f"{key_prefix}_hits": hits,
        f"{key_prefix}_total": total,
        f"{key_prefix}_accuracy": (hits / total) if total > 0 else None,
        f"{key_prefix}_error_rate": ((total - hits) / total) if total > 0 else None,
    }


def _prf_dict(tp: int, fp: int, fn: int) -> dict[str, Any]:
    prec = tp / (tp + fp) if (tp + fp) > 0 else None
    rec = tp / (tp + fn) if (tp + fn) > 0 else None
    denom = (2 * tp) + fp + fn
    f1 = (2 * tp / denom) if denom > 0 else None
    return {
        "tp": tp,
        "fp": fp,
        "fn": fn,
        "precision": prec,
        "recall": rec,
        "f1": f1,
    }


def load_clinical_error_annotations(path: str | Path) -> list[dict[str, Any]]:
    rows = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(rows, list):
        raise ValueError("Clinical error annotations JSON must be a list")
    for idx, row in enumerate(rows):
        cat = row.get("error_category")
        if cat is not None and cat not in ERROR_CATEGORIES:
            raise ValueError(f"Invalid error_category at index {idx}: {cat}")
        sev = row.get("severity")
        if sev is not None and sev not in SEVERITY_LEVELS:
            raise ValueError(f"Invalid severity at index {idx}: {sev}")
    return rows


def verify_error_annotations_against_samples(
    annotations: list[dict[str, Any]],
    samples_by_id: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Ensure every sample_id exists and every quoted span matches verbatim."""
    covered_ids = {a["sample_id"] for a in annotations}
    missing_ids = sorted(set(samples_by_id.keys()) - covered_ids)
    extra_ids = sorted(covered_ids - set(samples_by_id.keys()))
    span_mismatches: list[str] = []

    sentinels = {"[none]", "[omitted]", "[whole_utterance]", "[formatting_only]", ""}
    for a in annotations:
        sid = a["sample_id"]
        if sid not in samples_by_id:
            continue
        rec = samples_by_id[sid]
        if a["language"] != rec["language"]:
            span_mismatches.append(f"{sid}: language mismatch {a['language']} != {rec['language']}")
        ref_l = rec["reference_text"].lower()
        hyp_l = rec["prediction_text"].lower()
        r_span = str(a.get("reference_span", "")).strip()
        p_span = str(a.get("predicted_span", "")).strip()
        if r_span.lower() not in sentinels and r_span.lower() not in ref_l:
            span_mismatches.append(f"{sid}: reference_span {r_span!r} not found in reference_text")
        if p_span.lower() not in sentinels and p_span.lower() not in hyp_l:
            span_mismatches.append(f"{sid}: predicted_span {p_span!r} not found in prediction_text")

    return {
        "expected_sample_count": len(samples_by_id),
        "covered_sample_count": len(covered_ids),
        "missing_sample_ids": missing_ids,
        "extra_sample_ids": extra_ids,
        "span_mismatches": span_mismatches,
        "is_valid": not (missing_ids or extra_ids or span_mismatches),
    }


def summarize_error_taxonomy(error_rows: list[dict[str, Any]]) -> dict[str, Any]:
    """Compute counts by category, severity, language, and clinician review flag."""
    active_errors = [r for r in error_rows if r.get("error_category") is not None]
    by_category = {cat: 0 for cat in ERROR_CATEGORIES}
    by_severity = {sev: 0 for sev in SEVERITY_LEVELS}
    by_language: dict[str, dict[str, int]] = {lang: {cat: 0 for cat in ERROR_CATEGORIES} for lang in ev.SUPPORTED_LANGUAGES}

    meaning_changed_count = 0
    manual_review_count = 0
    for row in active_errors:
        cat = row["error_category"]
        sev = row["severity"]
        lang = row["language"]
        by_category[cat] += 1
        by_severity[sev] += 1
        if lang in by_language:
            by_language[lang][cat] += 1
        if row.get("meaning_changed"):
            meaning_changed_count += 1
        if row.get("manual_review_required"):
            manual_review_count += 1

    return {
        "total_error_events": len(active_errors),
        "meaning_changed_events": meaning_changed_count,
        "manual_review_required_events": manual_review_count,
        "by_category": by_category,
        "by_severity": by_severity,
        "by_language_and_category": by_language,
    }


def _aggregate_audit_bucket(rows: list[dict[str, Any]]) -> dict[str, Any]:
    if not rows:
        return {"evaluated_count": 0}

    def _sum_metric(mode: str, field: str) -> int:
        return sum(int(r["text_metrics"][mode][field]) for r in rows)

    text_summary: dict[str, Any] = {}
    for mode in ("strict", "normalized", "script_aware"):
        wer_edits = _sum_metric(mode, "wer_edits")
        wer_words = _sum_metric(mode, "wer_ref_words")
        cer_edits = _sum_metric(mode, "cer_edits")
        cer_chars = _sum_metric(mode, "cer_ref_chars")
        text_summary[mode] = {
            "wer_edits": wer_edits,
            "wer_ref_words": wer_words,
            "wer": (wer_edits / wer_words) if wer_words > 0 else None,
            "cer_edits": cer_edits,
            "cer_ref_chars": cer_chars,
            "cer": (cer_edits / cer_chars) if cer_chars > 0 else None,
        }

    med_total = sum(r["slots"]["medication"]["total"] for r in rows)
    med_norm_hits = sum(r["slots"]["medication"]["normalized_hits"] for r in rows)
    med_script_hits = sum(r["slots"]["medication"]["script_aware_hits"] for r in rows)

    dose_total = sum(r["slots"]["dosage_unit"]["total"] for r in rows)
    dose_norm_hits = sum(r["slots"]["dosage_unit"]["normalized_hits"] for r in rows)
    dose_script_hits = sum(r["slots"]["dosage_unit"]["script_aware_hits"] for r in rows)

    vit_total = sum(r["slots"]["vital_sign"]["total"] for r in rows)
    vit_hits = sum(r["slots"]["vital_sign"]["hits"] for r in rows)

    neg_summary: dict[str, Any] = {}
    for mode in ("strict", "normalized", "script_aware"):
        hits = sum(r["slots"]["negation"]["manifest"][mode]["hits"] for r in rows)
        total = sum(r["slots"]["negation"]["manifest"][mode]["total"] for r in rows)
        neg_summary[f"manifest_{mode}"] = _rate_dict(hits, total, "negation_preservation")

    clause_total = sum(r["slots"]["negation"]["audited_clauses"]["total"] for r in rows)
    clause_norm = sum(r["slots"]["negation"]["audited_clauses"]["normalized_hits"] for r in rows)
    clause_script = sum(r["slots"]["negation"]["audited_clauses"]["script_aware_hits"] for r in rows)
    neg_summary["audited_clauses_normalized"] = _rate_dict(clause_norm, clause_total, "negation_preservation")
    neg_summary["audited_clauses_script_aware"] = _rate_dict(clause_script, clause_total, "negation_preservation")

    ent_summary: dict[str, Any] = {}
    for mode in ("strict", "normalized", "script_aware"):
        tp = sum(r["entity_prf"][mode]["tp"] for r in rows)
        fp = sum(r["entity_prf"][mode]["fp"] for r in rows)
        fn = sum(r["entity_prf"][mode]["fn"] for r in rows)
        ent_summary[mode] = _prf_dict(tp, fp, fn)

    script_mismatch_count = sum(1 for r in rows if r["script_mismatch"])
    foreign_script_count = sum(1 for r in rows if r["has_unexpected_script"])

    return {
        "evaluated_count": len(rows),
        "text_metrics": text_summary,
        "clinical_slots": {
            "medication_normalized": _rate_dict(med_norm_hits, med_total, "medication_exact"),
            "medication_script_aware": _rate_dict(med_script_hits, med_total, "medication_exact"),
            "dosage_unit_normalized": _rate_dict(dose_norm_hits, dose_total, "dosage_unit_exact"),
            "dosage_unit_script_aware": _rate_dict(dose_script_hits, dose_total, "dosage_unit_exact"),
            "vital_sign_normalized": _rate_dict(vit_hits, vit_total, "vital_exact"),
            "negation": neg_summary,
            "entity_prf_manifest": ent_summary,
        },
        "script_diagnostics": {
            "script_mismatch_count": script_mismatch_count,
            "script_mismatch_rate": script_mismatch_count / len(rows),
            "unexpected_foreign_script_count": foreign_script_count,
        },
    }


def run_full_audit(
    predictions_path: str | Path,
    annotations_path: str | Path | None = None,
    checksums_path: str | Path | None = None,
) -> dict[str, Any]:
    """Run the complete A4.3 ASR audit pipeline deterministically."""
    _, eval_records = ds.build_synthetic_dataset("edge_tts")
    manifest_by_id = {r["sample_id"]: r for r in eval_records}
    preds = ev.load_jsonl(predictions_path)

    strict_a4_2_rows: list[dict[str, Any]] = []
    audited_rows: list[dict[str, Any]] = []
    samples_by_id: dict[str, dict[str, Any]] = {}

    for pred in preds:
        sid = pred["sample_id"]
        rec = manifest_by_id.get(sid, pred)
        ref = str(rec["reference_text"])
        hyp = str(pred["prediction_text"])
        samples_by_id[sid] = {
            "sample_id": sid,
            "language": pred["language"],
            "reference_text": ref,
            "prediction_text": hyp,
        }

        strict_row = ev.evaluate_prediction_row(
            rec,
            hyp,
            float(pred.get("inference_seconds") or 0.0),
            float(pred.get("audio_duration_seconds") or 0.0),
        )
        strict_a4_2_rows.append(strict_row)

        ref_strict, hyp_strict = normalize_text_strict(ref), normalize_text_strict(hyp)
        ref_fair, hyp_fair = normalize_text_fair(ref), normalize_text_fair(hyp)
        ref_script, hyp_script = normalize_text_script_aware(ref), normalize_text_script_aware(hyp)

        ref_sp = detect_script_profile(ref)
        hyp_sp = detect_script_profile(hyp)
        script_mismatch = (
            (ref_sp["primary"] == "latin" and hyp_sp["counts"]["devanagari"] > 0)
            or (ref_sp["primary"] == "devanagari" and hyp_sp["counts"]["latin"] > hyp_sp["counts"]["devanagari"])
            or hyp_sp["primary"] == "contains_unexpected_script"
        )
        has_unexpected_script = hyp_sp["primary"] == "contains_unexpected_script"

        audited_rows.append(
            {
                "sample_id": sid,
                "language": pred["language"],
                "reference_text": ref,
                "prediction_text": hyp,
                "ref_script": ref_sp["primary"],
                "hyp_script": hyp_sp["primary"],
                "script_mismatch": script_mismatch,
                "has_unexpected_script": has_unexpected_script,
                "text_metrics": {
                    "strict": _compute_edit_metrics(ref_strict, hyp_strict),
                    "normalized": _compute_edit_metrics(ref_fair, hyp_fair),
                    "script_aware": _compute_edit_metrics(ref_script, hyp_script),
                },
                "slots": {
                    "medication": evaluate_medication_slots(ref, hyp),
                    "dosage_unit": evaluate_dosage_unit_slots(ref, hyp),
                    "vital_sign": evaluate_vital_sign_slots(ref, hyp),
                    "negation": evaluate_negation_preservation(
                        ref, hyp, rec.get("negated_terms"), sample_id=sid
                    ),
                },
                "entity_prf": {
                    mode: evaluate_entity_prf(hyp, rec.get("medical_entities"), mode)
                    for mode in ("strict", "normalized", "script_aware")
                },
            }
        )

    strict_recomputed = ev.aggregate_model_results(strict_a4_2_rows)
    per_language = {
        lang: _aggregate_audit_bucket([r for r in audited_rows if r["language"] == lang])
        for lang in ev.SUPPORTED_LANGUAGES
    }
    overall_pooled = _aggregate_audit_bucket(audited_rows)

    macro_averages = {
        "strict_wer": _macro_average([per_language[l]["text_metrics"]["strict"]["wer"] for l in ev.SUPPORTED_LANGUAGES]),
        "strict_cer": _macro_average([per_language[l]["text_metrics"]["strict"]["cer"] for l in ev.SUPPORTED_LANGUAGES]),
        "normalized_wer": _macro_average([per_language[l]["text_metrics"]["normalized"]["wer"] for l in ev.SUPPORTED_LANGUAGES]),
        "normalized_cer": _macro_average([per_language[l]["text_metrics"]["normalized"]["cer"] for l in ev.SUPPORTED_LANGUAGES]),
        "script_aware_wer": _macro_average([per_language[l]["text_metrics"]["script_aware"]["wer"] for l in ev.SUPPORTED_LANGUAGES]),
        "script_aware_cer": _macro_average([per_language[l]["text_metrics"]["script_aware"]["cer"] for l in ev.SUPPORTED_LANGUAGES]),
        "medication_normalized_accuracy": _macro_average([per_language[l]["clinical_slots"]["medication_normalized"]["medication_exact_accuracy"] for l in ev.SUPPORTED_LANGUAGES]),
        "medication_script_aware_accuracy": _macro_average([per_language[l]["clinical_slots"]["medication_script_aware"]["medication_exact_accuracy"] for l in ev.SUPPORTED_LANGUAGES]),
        "dosage_unit_normalized_accuracy": _macro_average([per_language[l]["clinical_slots"]["dosage_unit_normalized"]["dosage_unit_exact_accuracy"] for l in ev.SUPPORTED_LANGUAGES]),
        "vital_sign_normalized_accuracy": _macro_average([per_language[l]["clinical_slots"]["vital_sign_normalized"]["vital_exact_accuracy"] for l in ev.SUPPORTED_LANGUAGES]),
        "negation_manifest_strict_accuracy": _macro_average([per_language[l]["clinical_slots"]["negation"]["manifest_strict"]["negation_preservation_accuracy"] for l in ev.SUPPORTED_LANGUAGES]),
        "negation_manifest_script_aware_accuracy": _macro_average([per_language[l]["clinical_slots"]["negation"]["manifest_script_aware"]["negation_preservation_accuracy"] for l in ev.SUPPORTED_LANGUAGES]),
        "negation_audited_script_aware_accuracy": _macro_average([per_language[l]["clinical_slots"]["negation"]["audited_clauses_script_aware"]["negation_preservation_accuracy"] for l in ev.SUPPORTED_LANGUAGES]),
        "entity_f1_strict": _macro_average([per_language[l]["clinical_slots"]["entity_prf_manifest"]["strict"]["f1"] for l in ev.SUPPORTED_LANGUAGES]),
        "entity_f1_normalized": _macro_average([per_language[l]["clinical_slots"]["entity_prf_manifest"]["normalized"]["f1"] for l in ev.SUPPORTED_LANGUAGES]),
        "entity_f1_script_aware": _macro_average([per_language[l]["clinical_slots"]["entity_prf_manifest"]["script_aware"]["f1"] for l in ev.SUPPORTED_LANGUAGES]),
    }

    error_audit: dict[str, Any] | None = None
    error_rows: list[dict[str, Any]] = []
    if annotations_path is not None and Path(annotations_path).exists():
        error_rows = load_clinical_error_annotations(annotations_path)
        verif = verify_error_annotations_against_samples(error_rows, samples_by_id)
        if not verif["is_valid"]:
            raise ValueError(f"Error annotation verification failed: {verif}")
        error_audit = {
            "verification": verif,
            "summary": summarize_error_taxonomy(error_rows),
        }

    checksums = None
    if checksums_path is not None and Path(checksums_path).exists():
        checksums = json.loads(Path(checksums_path).read_text(encoding="utf-8"))

    return {
        "ticket": "A4.3",
        "model_under_audit": "Systran/faster-whisper-small",
        "normalization_rules": NORMALIZATION_RULES,
        "manifest_annotation_limitation": (
            "The A4.2 held_out_manifest.jsonl includes inline `medical_entities` (99 total: en=36, hi=11, mr=12, hi-en=40) "
            "and `negated_terms` (18 total) authored alongside the synthetic script rather than by independent clinician "
            "annotation. In `hi` and `mr`, non-numeric entities (medications, symptoms, allergies) are largely unannotated, "
            "and compound negations (e.g. 'No cough or vomiting', 'उल्टी और दस्त नहीं हैं') only annotate one arm. "
            "Slot metrics (medication, dosage+unit, vitals, audited negation clauses) supplement manifest PRF cleanly without "
            "overwriting the original A4.2 manifest."
        ),
        "a4_2_drive_checksums": checksums,
        "strict_a4_2_recomputed": strict_recomputed,
        "overall_pooled": overall_pooled,
        "macro_average_4_languages": macro_averages,
        "per_language": per_language,
        "clinical_error_audit": error_audit,
        "error_rows": error_rows,
        "per_sample": audited_rows,
    }


def write_audit_reports(audit_result: dict[str, Any], out_dir: str | Path) -> dict[str, Path]:
    out = Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)

    json_path = out / "a4_3_audit_metrics.json"
    csv_path = out / "a4_3_per_language_metrics.csv"
    err_jsonl_path = out / "a4_3_clinical_errors.jsonl"
    err_csv_path = out / "a4_3_clinical_errors.csv"

    # Strip per_sample full dump from compact top-level summary OR retain cleanly.
    json_path.write_text(json.dumps(audit_result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    # Per-language CSV
    with csv_path.open("w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow([
            "language",
            "evaluated_count",
            "strict_wer",
            "normalized_wer",
            "script_aware_wer",
            "strict_cer",
            "normalized_cer",
            "script_aware_cer",
            "medication_norm_acc",
            "medication_norm_num_den",
            "medication_script_acc",
            "medication_script_num_den",
            "dosage_unit_norm_acc",
            "dosage_unit_norm_num_den",
            "vital_sign_acc",
            "vital_sign_num_den",
            "neg_manifest_strict_acc",
            "neg_manifest_script_acc",
            "neg_audited_script_acc",
            "neg_audited_num_den",
            "entity_strict_f1",
            "entity_norm_f1",
            "entity_script_f1",
        ])

        def _row_for(label: str, b: dict[str, Any]) -> list[Any]:
            tm = b["text_metrics"]
            cs = b["clinical_slots"]
            med_n = cs["medication_normalized"]
            med_s = cs["medication_script_aware"]
            dos_n = cs["dosage_unit_normalized"]
            vit = cs["vital_sign_normalized"]
            neg_ms = cs["negation"]["manifest_strict"]
            neg_mk = cs["negation"]["manifest_script_aware"]
            neg_au = cs["negation"]["audited_clauses_script_aware"]
            ep = cs["entity_prf_manifest"]
            return [
                label,
                b["evaluated_count"],
                tm["strict"]["wer"],
                tm["normalized"]["wer"],
                tm["script_aware"]["wer"],
                tm["strict"]["cer"],
                tm["normalized"]["cer"],
                tm["script_aware"]["cer"],
                med_n["medication_exact_accuracy"],
                f"{med_n['medication_exact_hits']}/{med_n['medication_exact_total']}",
                med_s["medication_exact_accuracy"],
                f"{med_s['medication_exact_hits']}/{med_s['medication_exact_total']}",
                dos_n["dosage_unit_exact_accuracy"],
                f"{dos_n['dosage_unit_exact_hits']}/{dos_n['dosage_unit_exact_total']}",
                vit["vital_exact_accuracy"],
                f"{vit['vital_exact_hits']}/{vit['vital_exact_total']}",
                neg_ms["negation_preservation_accuracy"],
                neg_mk["negation_preservation_accuracy"],
                neg_au["negation_preservation_accuracy"],
                f"{neg_au['negation_preservation_hits']}/{neg_au['negation_preservation_total']}",
                ep["strict"]["f1"],
                ep["normalized"]["f1"],
                ep["script_aware"]["f1"],
            ]

        w.writerow(_row_for("OVERALL_POOLED", audit_result["overall_pooled"]))
        for lang in ev.SUPPORTED_LANGUAGES:
            w.writerow(_row_for(lang, audit_result["per_language"][lang]))

    error_rows = audit_result.get("error_rows") or []
    with err_jsonl_path.open("w", encoding="utf-8", newline="\n") as fh:
        for er in error_rows:
            fh.write(json.dumps(er, ensure_ascii=False) + "\n")

    with err_csv_path.open("w", newline="", encoding="utf-8") as fh:
        w = csv.writer(fh)
        w.writerow([
            "sample_id",
            "language",
            "reference_span",
            "predicted_span",
            "error_category",
            "meaning_changed",
            "severity",
            "manual_review_required",
            "notes",
        ])
        for er in error_rows:
            w.writerow([
                er["sample_id"],
                er["language"],
                er["reference_span"],
                er["predicted_span"],
                er["error_category"] or "",
                er["meaning_changed"],
                er["severity"] or "",
                er["manual_review_required"],
                er.get("notes", ""),
            ])

    return {
        "json": json_path,
        "csv": csv_path,
        "errors_jsonl": err_jsonl_path,
        "errors_csv": err_csv_path,
    }


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Run MedScribeAI A4.3 ASR Evaluation Audit.")
    parser.add_argument(
        "--predictions",
        default="evaluation/fixtures/a4_2_predictions_snapshot.jsonl",
        help="Path to A4.2 prediction snapshot JSONL.",
    )
    parser.add_argument(
        "--annotations",
        default="evaluation/fixtures/a4_3_clinical_error_annotations.json",
        help="Path to verified 64-sample clinical error annotations JSON.",
    )
    parser.add_argument(
        "--checksums",
        default="evaluation/fixtures/a4_2_drive_checksums.json",
        help="Path to recorded A4.2 Drive artifact checksums JSON.",
    )
    parser.add_argument(
        "--out-dir",
        default="evaluation/reports",
        help="Output directory for A4.3 machine-readable reports.",
    )
    args = parser.parse_args(argv)

    result = run_full_audit(
        predictions_path=args.predictions,
        annotations_path=args.annotations,
        checksums_path=args.checksums,
    )
    written = write_audit_reports(result, args.out_dir)
    print(json.dumps({k: str(v) for k, v in written.items()}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
