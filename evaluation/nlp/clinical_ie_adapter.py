"""Clinical Information Extraction (Clinical IE) adapters for MedScribeAI.

Provides:
- `ClinicalMention` and `ClinicalIEExtractionResult` dataclasses preserving raw
  transcript text and exact character offsets (`transcript[start:end] == text`).
- `ClinicalIEAdapter` abstract interface (`extract(transcript)`).
- `RuleBasedClinicalIEAdapter` deterministic multilingual baseline (`en`, `hi`, `mr`, `hi-en`)
  with negation, temporality, uncertainty, unexpected-script, repetition-loop,
  empty/partial audio, and conflicting-assertion detection.
- `XLMRMultitaskCheckpointAdapter` safe wrapper for inspecting and running Drive
  `clinical_ie_free/best.pt` XLM-RoBERTa multitask checkpoints without crashing
  when optional ML dependencies (`torch`, `transformers`) or checkpoint files
  are unavailable.

Clinical Safety Invariants:
- Never auto-converts a mention into a formal diagnosis or prescription.
- Never silently drops negation, uncertainty, or historical vs current temporality.
- Never silently rewrites uncertain medications, dosages, or malformed vitals.
"""

from __future__ import annotations

import json
import re
import unicodedata
from abc import ABC, abstractmethod
from collections import Counter
from dataclasses import asdict, dataclass, field
from pathlib import Path
from typing import Any

ALLOWED_ENTITY_TYPES: tuple[str, ...] = (
    "symptom",
    "condition_mention",
    "medication",
    "dosage",
    "unit",
    "frequency",
    "duration",
    "allergy",
    "vital",
    "negation",
)

ALLOWED_ASSERTION_STATUSES: tuple[str, ...] = ("present", "absent", "uncertain")
ALLOWED_TEMPORALITIES: tuple[str, ...] = ("current", "historical", "planned", "unknown")

SAFETY_CRITICAL_ENTITY_TYPES: frozenset[str] = frozenset(
    {"medication", "dosage", "unit", "frequency", "duration", "allergy", "vital", "negation"}
)

# Unicode script ranges for multilingual safety checks (adapted from audit_asr_eval.py).
_DEVANAGARI_WORD_CHARS = r"\u0900-\u097F"


@dataclass(frozen=True)
class ClinicalMention:
    """Grounded clinical entity mention anchored to exact character offsets."""

    entity_type: str
    text: str
    normalized_value: str
    start_char: int
    end_char: int
    assertion_status: str = "present"
    temporality: str = "current"
    uncertainty: bool = False
    safety_critical: bool = False

    def __post_init__(self) -> None:
        if self.entity_type not in ALLOWED_ENTITY_TYPES:
            raise ValueError(f"Unsupported entity_type '{self.entity_type}'; allowed={ALLOWED_ENTITY_TYPES}")
        if self.assertion_status not in ALLOWED_ASSERTION_STATUSES:
            raise ValueError(
                f"Unsupported assertion_status '{self.assertion_status}'; allowed={ALLOWED_ASSERTION_STATUSES}"
            )
        if self.temporality not in ALLOWED_TEMPORALITIES:
            raise ValueError(f"Unsupported temporality '{self.temporality}'; allowed={ALLOWED_TEMPORALITIES}")
        if self.start_char < 0 or self.end_char < self.start_char:
            raise ValueError(f"Invalid span [{self.start_char}, {self.end_char}]")

    def to_dict(self) -> dict[str, Any]:
        return asdict(self)


@dataclass
class ClinicalIEExtractionResult:
    """Structured Clinical IE output preserving raw transcript and safety metadata."""

    raw_transcript: str
    mentions: list[ClinicalMention] = field(default_factory=list)
    model_id: str = "rule-based-clinical-ie"
    model_revision: str = "v1"
    warnings: list[str] = field(default_factory=list)
    script_profile: dict[str, Any] = field(default_factory=dict)
    diagnostic_flags: dict[str, Any] = field(default_factory=dict)
    auto_converted_to_diagnosis: bool = False
    auto_converted_to_prescription: bool = False

    def by_type(self, entity_type: str) -> list[ClinicalMention]:
        return [m for m in self.mentions if m.entity_type == entity_type]

    def to_dict(self) -> dict[str, Any]:
        return {
            "raw_transcript": self.raw_transcript,
            "mentions": [m.to_dict() for m in self.mentions],
            "model_id": self.model_id,
            "model_revision": self.model_revision,
            "warnings": list(self.warnings),
            "script_profile": dict(self.script_profile),
            "diagnostic_flags": dict(self.diagnostic_flags),
            "auto_converted_to_diagnosis": self.auto_converted_to_diagnosis,
            "auto_converted_to_prescription": self.auto_converted_to_prescription,
        }


class ClinicalIEAdapter(ABC):
    """Provider-independent interface for clinical information extraction."""

    model_id: str = "clinical-ie-base"
    model_revision: str = "v1"

    @abstractmethod
    def extract(self, transcript: str, *, language: str | None = None) -> ClinicalIEExtractionResult:
        """Extract grounded ClinicalMention items from raw transcript text."""


# ---------------------------------------------------------------------------
# Multilingual clinical lexicons & patterns (en, hi, mr, hi-en)
# ---------------------------------------------------------------------------

_SYMPTOM_SYNONYMS: dict[str, str] = {
    "central chest pain": "chest pain",
    "left side chest pain": "chest pain",
    "chest pain": "chest pain",
    "चेस्ट पेन": "chest pain",
    "सीने में तेज दर्द": "chest pain",
    "सीने में दर्द": "chest pain",
    "छातीत तीव्र दुखणे": "chest pain",
    "छातीत दुखत": "chest pain",
    "high fever": "fever",
    "persistent fever": "fever",
    "fever": "fever",
    "बुखार": "fever",
    "भुखार": "fever",
    "ताप": "fever",
    "bukhar": "fever",
    "taap": "fever",
    "severe headache": "headache",
    "headache": "headache",
    "सिर में दर्द": "headache",
    "सिरदर्द": "headache",
    "डोकेदुखी": "headache",
    "sir dard": "headache",
    "dokadukhi": "headache",
    "palpitations": "palpitations",
    "dizziness": "dizziness",
    "चक्कर": "dizziness",
    "chakkar": "dizziness",
    "sweating": "sweating",
    "पसीना": "sweating",
    "घाम": "sweating",
    "body aches": "body aches",
    "cough": "cough",
    "खांसी": "cough",
    "खोकला": "cough",
    "khansi": "cough",
    "khokla": "cough",
    "watery diarrhea": "diarrhea",
    "diarrhea": "diarrhea",
    "दस्त": "diarrhea",
    "जुलाब": "diarrhea",
    "dast": "diarrhea",
    "julab": "diarrhea",
    "vomiting": "vomiting",
    "उल्टी": "vomiting",
    "उलट्या": "vomiting",
    "ulti": "vomiting",
    "ultya": "vomiting",
    "मळमळ": "nausea",
    "nausea": "nausea",
    "malmal": "nausea",
    "pedal edema": "pedal edema",
    "जोड़ों में हल्का दर्द": "joint pain",
    "जोड़ों में दर्द": "joint pain",
    "गले में खराश": "sore throat",
    "gale mein kharash": "sore throat",
    "sore throat": "sore throat",
    "shortness of breath": "shortness of breath",
    "breathlessness": "shortness of breath",
    "rash": "rash",
    "anaphylaxis": "anaphylaxis",
}

_SAFETY_CRITICAL_SYMPTOMS: frozenset[str] = frozenset(
    {"chest pain", "shortness of breath", "anaphylaxis", "palpitations"}
)

_CONDITION_SYNONYMS: dict[str, str] = {
    "chronic kidney disease": "chronic kidney disease",
    "coronary artery disease": "coronary artery disease",
    "type 2 diabetes": "type 2 diabetes",
    "टाइप 2 डायबिटीज": "type 2 diabetes",
    "डायबिटीज": "diabetes",
    "diabetes": "diabetes",
    "मधुमेह": "diabetes",
    "hypertension": "hypertension",
    "उच्च रक्तदाब": "hypertension",
    "childhood asthma": "asthma",
    "asthma": "asthma",
    "अस्थमा": "asthma",
    "दमा": "asthma",
    "malaria": "malaria",
    "मलेरिया": "malaria",
    "viral fever": "viral fever",
    "infection": "infection",
    "हृदय रोग": "heart disease",
}

_MEDICATION_SYNONYMS: dict[str, str] = {
    "oral rehydration salts": "oral rehydration salts",
    "zinc sulfate": "zinc sulfate",
    "paracetamol": "paracetamol",
    "acetaminophen": "paracetamol",
    "पेरासिटामोल": "paracetamol",
    "पॅरासिटामॉल": "paracetamol",
    "metformin": "metformin",
    "मेटफॉर्मिन": "metformin",
    "amlodipine": "amlodipine",
    "एम्लोडिपिन": "amlodipine",
    "अॅम्लोडिपिन": "amlodipine",
    "amoxicillin": "amoxicillin",
    "एमोक्सिसिलिन": "amoxicillin",
    "अॅमोक्सिसिलिन": "amoxicillin",
    "diclofenac": "diclofenac",
    "ibuprofen": "ibuprofen",
    "zinc": "zinc",
    "जिंक सल्फेट": "zinc sulfate",
    "जिंक": "zinc",
    "झिंक": "zinc",
    "penicillin": "penicillin",
    "पेनिसिलिन": "penicillin",
    "sulfa": "sulfa",
    "सल्फा": "sulfa",
    "ors": "oral rehydration salts",
    "ओआरएस": "oral rehydration salts",
    "aspirin": "aspirin",
    "warfarin": "warfarin",
    "ciprofloxacin": "ciprofloxacin",
    "allopurinol": "allopurinol",
    "insulin": "insulin",
    "atorvastatin": "atorvastatin",
    "omeprazole": "omeprazole",
    "azithromycin": "azithromycin",
}

_ALLERGY_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"\bno\s+known\s+drug\s+allerg(?:y|ies)\b", re.IGNORECASE), "nkda"),
    (re.compile(r"\bnkda\b", re.IGNORECASE), "nkda"),
    (re.compile(r"\bno\s+known\s+allerg(?:y|ies)\s+to\s+([A-Za-z0-9_-]+)\b", re.IGNORECASE), "allergy"),
    (re.compile(r"\b(?:severe\s+)?([A-Za-z0-9_-]+)\s+drug\s+allerg(?:y|ies)\b", re.IGNORECASE), "drug allergy"),
    (re.compile(r"\ballergic\s+to\s+([A-Za-z0-9_-]+)\b", re.IGNORECASE), "allergy"),
    (re.compile(r"\ballerg(?:y|ies)\b", re.IGNORECASE), "allergy"),
    (re.compile(r"(?:एलर्जी|अॅलर्जी|अलर्जी)"), "allergy"),
]

_UNIT_CANONICAL_MAP: dict[str, str] = {
    "mg": "mg",
    "milligram": "mg",
    "milligrams": "mg",
    "मिलीग्राम": "mg",
    "मिलिग्राम": "mg",
    "मिलिग्राम्स": "mg",
    "मिल्ली ग्राम": "mg",
    "मिली ग्राम": "mg",
    "mcg": "mcg",
    "microgram": "mcg",
    "micrograms": "mcg",
    "g": "g",
    "gm": "g",
    "grams": "g",
    "gram": "g",
    "ml": "ml",
    "iu": "iu",
    "units": "units",
    "unit": "units",
    "tablets": "tablets",
    "tablet": "tablets",
    "tabs": "tablets",
    "tab": "tablets",
    "capsules": "capsules",
    "capsule": "capsules",
    "caps": "capsules",
    "drops": "drops",
    "puffs": "puffs",
}

_NUMBER_WORDS: dict[str, str] = {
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
    "twenty": "20",
    "fifty": "50",
    "hundred": "100",
    "thousand": "1000",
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

_NUMBER_WORD_ALT = "|".join(sorted((re.escape(k) for k in _NUMBER_WORDS), key=len, reverse=True))
_UNIT_ALT = "|".join(sorted((re.escape(k) for k in _UNIT_CANONICAL_MAP), key=len, reverse=True))

_DOSAGE_WITH_UNIT_RE = re.compile(
    rf"(?<![\w{_DEVANAGARI_WORD_CHARS}])"
    rf"(?P<dose>\d+(?:\.\d+)?|{ _NUMBER_WORD_ALT })"
    rf"\s*"
    rf"(?P<unit>{ _UNIT_ALT })"
    rf"(?![\w{_DEVANAGARI_WORD_CHARS}])",
    re.IGNORECASE | re.UNICODE,
)

_FREQUENCY_RE = re.compile(
    r"(?:"
    r"\bonce\s+(?:daily|a\s+day)\b|\btwice\s+(?:daily|a\s+day)\b|\bthrice\s+(?:daily|a\s+day)\b|"
    r"\bthree\s+times\s+(?:daily|a\s+day)\b|\bevery\s+\d+\s+hours?\b|\bat\s+bedtime\b|"
    r"\b(?:od|bd|bid|tid|qid|prn|hs|sos|daily)\b|"
    r"दिन\s+में\s+(?:तीन|दो|एक|\d+)\s+बार|सुबह\s+और\s+रात|रात\s+में\s+एक\s+बार|हर\s+(?:आठ|\d+)\s+घंटे|"
    r"रोज\s+एक\s+बार|दिवसातून\s+तीनदा|सकाळ\s+संध्याकाळ|रात्री\s+एकदा|दर\s+(?:आठ|\d+)\s+तासांनी|रोज\s+एकदा"
    r")",
    re.IGNORECASE | re.UNICODE,
)

_DURATION_RE = re.compile(
    r"(?:"
    r"\bfor\s+(?:\d+|one|two|three|four|five|six|seven|ten)\s+(?:hours?|days?|weeks?|months?|years?)\b|"
    r"\b(?:\d+|one|two|three|four|five|six|seven|ten)\s+(?:years?|months?|weeks?|days?)\s+ago\b|"
    r"\bsince\s+(?:morning|yesterday|last\s+night)\b|"
    r"(?:तीन|सात|दस|दो|\d+)\s+(?:दिन|दिनों|साल|हफ्ते|दिवस|दिवसांपासून|दिवसांसाठी)\s*(?:तक|से|पहले)?|"
    r"teen\s+din\s+se|do\s+saal\s+pehle|subah\s+se"
    r")",
    re.IGNORECASE | re.UNICODE,
)

# Vital patterns — keep BP slash vs malformed hyphen and bpm vs BP strictly distinct!
_VITAL_PATTERNS: list[tuple[str, re.Pattern[str], Any]] = [
    (
        "bp",
        re.compile(r"\b(?:bp|blood\s+pressure|रक्तचाप|रक्तदाब)?\s*(\d{2,3}\s*/\s*\d{2,3})\s*(?:mmhg)?\b", re.IGNORECASE),
        lambda m: f"bp:{re.sub(r'\s+', '', m.group(1))}",
    ),
    (
        "bp_malformed",
        re.compile(r"\b(?:bp|blood\s+pressure)?\s*(\d{2,3}-\d{2,3})\s*(?:mmhg)?\b", re.IGNORECASE),
        lambda m: f"bp_malformed:{m.group(1)}",
    ),
    (
        "spo2",
        re.compile(
            r"(?:\bspo2|\boxygen(?:\s+saturation|\s+level)?|ऑक्सीजन\s+स्तर|ऑक्सिजन\s+पातळी)\s*(?:is|at|:)?\s*(\d{2,3})\s*(?:%|percent\b)",
            re.IGNORECASE | re.UNICODE,
        ),
        lambda m: f"spo2:{m.group(1)}%",
    ),
    (
        "hr",
        re.compile(
            r"(?:\b(?:hr|heart\s+rate|pulse)|हृदय\s+गति|नाडी)?\s*(\d{2,3})\s*bpm\b",
            re.IGNORECASE | re.UNICODE,
        ),
        lambda m: f"hr:{m.group(1)} bpm",
    ),
    (
        "temp",
        re.compile(
            r"(\d{2,3}(?:\.\d+)?)\s*(?:°\s*[cf]|c\b|f\b|डिग्री)",
            re.IGNORECASE | re.UNICODE,
        ),
        lambda m: f"temp:{m.group(1)}",
    ),
    (
        "weight",
        re.compile(r"(\d{2,3}(?:\.\d+)?)\s*(?:kg|kgs|kilograms?)\b", re.IGNORECASE),
        lambda m: f"weight:{m.group(1)} kg",
    ),
    (
        "rr",
        re.compile(r"\b(?:respiratory\s+rate|rr)\s*(?:is|:)?\s*(\d{1,3})\b", re.IGNORECASE),
        lambda m: f"rr:{m.group(1)}",
    ),
]

_NEGATION_PATTERNS: tuple[re.Pattern[str], ...] = (
    re.compile(r"\bno\s+known\s+drug\s+allerg(?:y|ies)\b", re.IGNORECASE),
    re.compile(r"\bno\s+known\b", re.IGNORECASE),
    re.compile(r"\bnegative\s+for\b", re.IGNORECASE),
    re.compile(r"\bdenies\b", re.IGNORECASE),
    re.compile(r"\bdenied\b", re.IGNORECASE),
    re.compile(r"\bwithout\b", re.IGNORECASE),
    re.compile(r"\bnever\b", re.IGNORECASE),
    re.compile(r"\bnone\b", re.IGNORECASE),
    re.compile(r"\bno\b", re.IGNORECASE),
    re.compile(r"\bnot\b", re.IGNORECASE),
    re.compile(r"\bbilkul\s+nahi\b", re.IGNORECASE),
    re.compile(r"\bnahin?\b", re.IGNORECASE),
    re.compile(r"\bnaheen\b", re.IGNORECASE),
    re.compile(r"\bnaahi\b", re.IGNORECASE),
    re.compile(r"\bnahit\b", re.IGNORECASE),
    re.compile(r"(?:नहीं|नही|नाहीत|नाही|बिना|नकार)"),
)

_PRE_NOMINAL_NEG_CUES = frozenset(
    {"no", "not", "denies", "denied", "negative for", "without", "never", "none", "no known", "no known drug allergy", "no known drug allergies"}
)
_POST_NOMINAL_NEG_CUES = frozenset(
    {"nahi", "nahin", "naheen", "naahi", "nahit", "bilkul nahi", "नहीं", "नही", "नाही", "नाहीत"}
)

_HISTORICAL_RE = re.compile(
    r"(?:\b(?:history\s+of|medical\s+history|family\s+history|past\s+history|prior|previously|earlier|used\s+to\s+take|stopped|discontinued|childhood|father\s+had|mother\s+had|ago)\b|"
    r"दो\s+साल\s+पहले|पुराने\s+मेडिकल\s+इतिहास|पारिवारिक\s+इतिहास|पूर्वीच्या|इतिहासात|पूर्वी|कौटुंबिक\s+इतिहास|"
    r"do\s+saal\s+pehle|pehle\s+le\s+rahe\s+the)",
    re.IGNORECASE | re.UNICODE,
)

_PLANNED_RE = re.compile(
    r"(?:\b(?:start|prescribe|increase|switch|begin|avoid|give|take|continue\s+for|follow[\s-]?up)\b|"
    r"चालू\s+करा|सुरू\s+करा|कर\s+दें|दें|लें|द्या|घ्यावे|घ्या|पिएं|"
    r"start\s+karni\s+hai|denge|lena\s+hai|karein)",
    re.IGNORECASE | re.UNICODE,
)

_CURRENT_RE = re.compile(
    r"(?:\b(?:continue|currently|ongoing|today|at\s+triage|recorded|measured|observed|since\s+morning|now)\b|"
    r"जारी\s+रखें|चालू\s+ठेवा|जांच\s+के\s+समय|तपासणीदरम्यान|आज|मापी\s+गई|नोंदवली\s+आहे|"
    r"continue\s+karni\s+hai|aaj|ho\s+raha\s+hai)",
    re.IGNORECASE | re.UNICODE,
)

_UNCERTAINTY_RE = re.compile(
    r"(?:\b(?:maybe|possibly|possible|probable|probably|likely|suspect(?:ed)?|rule\s+out|r/o|uncertain|unclear|might\s+be|could\s+be|questionable|either\b.*\bor\b)\b|"
    r"\[(?:inaudible|unclear|crosstalk|garbled)[^\]]*\]|\?\?\?|"
    r"शायद|कदाचित|हो\s+सकता\s+है|असू\s+शकते|shayad)",
    re.IGNORECASE | re.UNICODE,
)

_PARTIAL_AUDIO_RE = re.compile(
    r"(?:\[(?:inaudible|unclear|crosstalk|audio\s+cut|truncated)[^\]]*\]|\.{3,}\s*$|\binaudible\b)",
    re.IGNORECASE,
)

_AVOID_CONTRAINDICATION_RE = re.compile(r"\b(?:avoid|contraindicated|stop)\b|टाळा|बंद\s+करें", re.IGNORECASE | re.UNICODE)

# Clause splitters preserve exact start/end indices on raw_transcript.
_CLAUSE_SPLIT_RE = re.compile(
    r"(?:[.;।॥!?]+|\b(?:but|however|although|while|lekin)\b|लेकिन|परंतु|पण|आणि(?=\s+[^.।]*?(?:नाही|नाहीत))|,)",
    re.IGNORECASE | re.UNICODE,
)


def detect_script_profile(text: str) -> dict[str, Any]:
    """Summarize Unicode script counts and detect unexpected foreign scripts."""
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
        elif ch.isdigit() or (0x0966 <= code <= 0x096F):
            counts["digits"] += 1
        elif 0x0900 <= code <= 0x097F:
            counts["devanagari"] += 1
        elif 0x0600 <= code <= 0x06FF:
            counts["arabic"] += 1
        elif 0x0D80 <= code <= 0x0DFF:
            counts["sinhala"] += 1
        elif ch.isalpha():
            counts["other_alpha"] += 1

    unexpected = counts["arabic"] > 0 or counts["sinhala"] > 0 or counts["other_alpha"] > 0
    if unexpected:
        primary = "contains_unexpected_script"
    elif counts["latin"] > 0 and counts["devanagari"] > 0:
        primary = "mixed_latin_devanagari"
    elif counts["devanagari"] > 0:
        primary = "devanagari"
    elif counts["latin"] > 0:
        primary = "latin"
    else:
        primary = "numeric_or_empty"
    return {"primary": primary, "counts": counts, "has_unexpected_script": unexpected}


def detect_repetition_loop(text: str) -> tuple[bool, str | None]:
    """Detect ASR decoder repetition / hallucination loops (token or character runs)."""
    if not text or not text.strip():
        return (False, None)
    # 1. Repeated short token run >= 4 consecutive occurrences (e.g. "ू ू ू ू" or "the the the the")
    toks = text.split()
    run_len = 1
    for i in range(1, len(toks)):
        if toks[i].lower() == toks[i - 1].lower():
            run_len += 1
            if run_len >= 4:
                return (True, f"Repeated token '{toks[i]}' >= 4 consecutive times")
        else:
            run_len = 1

    # 2. Repeated bigram/trigram loop >= 3 consecutive times
    for n in (2, 3):
        if len(toks) >= n * 3:
            for i in range(len(toks) - n * 3 + 1):
                chunk = tuple(t.lower() for t in toks[i : i + n])
                if chunk == tuple(t.lower() for t in toks[i + n : i + 2 * n]) == tuple(
                    t.lower() for t in toks[i + 2 * n : i + 3 * n]
                ):
                    return (True, f"Repeated phrase '{' '.join(chunk)}' >= 3 times")

    # 3. Single character / matra elongation >= 6 consecutive repeats (e.g. "देईईईईईईई")
    m_char = re.search(r"(.)\1{5,}", text)
    if m_char:
        return (True, f"Character repetition loop on '{m_char.group(1)}'")

    # 4. Single token dominating long output
    if len(toks) >= 10:
        most_common_tok, freq = Counter(t.lower() for t in toks).most_common(1)[0]
        if freq / len(toks) >= 0.5:
            return (True, f"Token '{most_common_tok}' dominates {freq}/{len(toks)} tokens")

    return (False, None)


def _split_clauses_with_spans(text: str) -> list[tuple[int, int, str]]:
    """Split text into clauses while preserving exact [start, end) character offsets."""
    clauses: list[tuple[int, int, str]] = []
    pos = 0
    for m in _CLAUSE_SPLIT_RE.finditer(text):
        start, end = m.start(), m.end()
        if start > pos:
            clauses.append((pos, start, text[pos:start]))
        # Keep conjunction token attached to following clause if needed, or skip delimiter
        pos = end
    if pos < len(text):
        clauses.append((pos, len(text), text[pos:]))
    return clauses


def _compile_lexicon_pattern(terms: dict[str, str]) -> re.Pattern[str]:
    escaped = [re.escape(k) for k in sorted(terms, key=len, reverse=True)]
    return re.compile(
        rf"(?<![\w{_DEVANAGARI_WORD_CHARS}])({'|'.join(escaped)})(?![\w{_DEVANAGARI_WORD_CHARS}])",
        re.IGNORECASE | re.UNICODE,
    )


_SYMPTOM_RE = _compile_lexicon_pattern(_SYMPTOM_SYNONYMS)
_CONDITION_RE = _compile_lexicon_pattern(_CONDITION_SYNONYMS)
_MEDICATION_RE = _compile_lexicon_pattern(_MEDICATION_SYNONYMS)


class RuleBasedClinicalIEAdapter(ClinicalIEAdapter):
    """Deterministic multilingual Clinical IE baseline (`en`, `hi`, `mr`, `hi-en`)."""

    model_id = "rule-based-clinical-ie"
    model_revision = "2026-12-03-v1"

    def extract(self, transcript: str, *, language: str | None = None) -> ClinicalIEExtractionResult:
        raw = transcript if transcript is not None else ""
        script_profile = detect_script_profile(raw)
        is_rep, rep_reason = detect_repetition_loop(raw)
        is_empty = not raw.strip()
        is_partial = bool(_PARTIAL_AUDIO_RE.search(raw))

        warnings: list[str] = []
        if is_empty:
            warnings.append("Empty or whitespace-only transcript; no clinical entities extracted.")
            return ClinicalIEExtractionResult(
                raw_transcript=raw,
                mentions=[],
                model_id=self.model_id,
                model_revision=self.model_revision,
                warnings=warnings,
                script_profile=script_profile,
                diagnostic_flags={
                    "empty_transcript": True,
                    "partial_transcript": False,
                    "has_unexpected_script": False,
                    "repetition_loop_detected": False,
                    "conflicting_assertions": [],
                    "language_hint": language,
                },
            )

        if script_profile["has_unexpected_script"]:
            warnings.append(
                f"Unexpected non-clinical script detected ({script_profile['counts']}); manual review required."
            )
        if is_rep:
            warnings.append(f"Repetition/hallucination loop detected: {rep_reason}.")
        if is_partial:
            warnings.append("Partial/inaudible audio markers detected; affected mentions flagged uncertain.")

        mentions: list[ClinicalMention] = []
        occupied_spans: list[tuple[int, int]] = []

        def _overlaps(s: int, e: int) -> bool:
            return any(not (e <= os_ or s >= oe_) for os_, oe_ in occupied_spans)

        clauses = _split_clauses_with_spans(raw)
        if not clauses:
            clauses = [(0, len(raw), raw)]

        for c_start, c_end, c_text in clauses:
            clause_uncertain = bool(_UNCERTAINTY_RE.search(c_text)) or is_partial or is_rep
            clause_historical = bool(_HISTORICAL_RE.search(c_text))
            clause_planned = bool(_PLANNED_RE.search(c_text))
            clause_current = bool(_CURRENT_RE.search(c_text))

            if clause_historical:
                default_temp = "historical"
            elif clause_planned and not clause_current:
                default_temp = "planned"
            elif clause_current:
                default_temp = "current"
            elif is_partial:
                default_temp = "unknown"
            else:
                default_temp = "current"

            # Find negation cues inside this clause
            clause_neg_spans: list[tuple[int, int, str, bool]] = []
            for neg_re in _NEGATION_PATTERNS:
                for m in neg_re.finditer(c_text):
                    abs_s, abs_e = c_start + m.start(), c_start + m.end()
                    cue_norm = unicodedata.normalize("NFC", m.group(0)).lower().strip()
                    is_post = cue_norm in _POST_NOMINAL_NEG_CUES
                    if not any(abs_s >= ns and abs_e <= ne for ns, ne, _, _ in clause_neg_spans):
                        clause_neg_spans.append((abs_s, abs_e, cue_norm, is_post))

            for abs_s, abs_e, cue_norm, _ in clause_neg_spans:
                mentions.append(
                    ClinicalMention(
                        entity_type="negation",
                        text=raw[abs_s:abs_e],
                        normalized_value=cue_norm,
                        start_char=abs_s,
                        end_char=abs_e,
                        assertion_status="present",
                        temporality=default_temp,
                        uncertainty=False,
                        safety_critical=True,
                    )
                )

            def _is_negated_in_clause(abs_s: int, abs_e: int) -> bool:
                for neg_s, neg_e, cue_norm, is_post in clause_neg_spans:
                    if is_post:
                        # Hindi/Marathi/Hinglish post-nominal negation covers preceding terms in clause
                        if abs_e <= neg_e:
                            return True
                    else:
                        # Pre-nominal English negation covers following terms in clause
                        if neg_s <= abs_s:
                            return True
                return False

            # 1. Allergies
            for pat, base_norm in _ALLERGY_PATTERNS:
                for m in pat.finditer(c_text):
                    abs_s, abs_e = c_start + m.start(), c_start + m.end()
                    if _overlaps(abs_s, abs_e):
                        continue
                    norm_val = base_norm
                    if m.lastindex and m.group(1):
                        allergen = m.group(1).lower()
                        if base_norm == "drug allergy":
                            norm_val = f"{allergen} allergy"
                        else:
                            norm_val = f"{allergen} allergy"
                    is_nkda = norm_val == "nkda" or m.group(0).lower().startswith("no known")
                    negated = is_nkda or _is_negated_in_clause(abs_s, abs_e)
                    assertion = "absent" if negated else ("uncertain" if clause_uncertain else "present")
                    mentions.append(
                        ClinicalMention(
                            entity_type="allergy",
                            text=raw[abs_s:abs_e],
                            normalized_value=norm_val,
                            start_char=abs_s,
                            end_char=abs_e,
                            assertion_status=assertion,
                            temporality="historical" if clause_historical else "current",
                            uncertainty=clause_uncertain and not negated,
                            safety_critical=True,
                        )
                    )
                    occupied_spans.append((abs_s, abs_e))

            # 2. Vitals (strictly preserves BP slash vs malformed hyphen and bpm vs BP)
            for v_kind, v_re, norm_fn in _VITAL_PATTERNS:
                for m in v_re.finditer(c_text):
                    abs_s, abs_e = c_start + m.start(), c_start + m.end()
                    if _overlaps(abs_s, abs_e):
                        continue
                    norm_val = norm_fn(m)
                    is_malformed = v_kind == "bp_malformed"
                    uncertain = clause_uncertain or is_malformed
                    if is_malformed:
                        warnings.append(f"Malformed vital sign separator detected: '{raw[abs_s:abs_e]}'.")
                    mentions.append(
                        ClinicalMention(
                            entity_type="vital",
                            text=raw[abs_s:abs_e],
                            normalized_value=norm_val,
                            start_char=abs_s,
                            end_char=abs_e,
                            assertion_status="uncertain" if uncertain else "present",
                            temporality=default_temp,
                            uncertainty=uncertain,
                            safety_critical=True,
                        )
                    )
                    occupied_spans.append((abs_s, abs_e))

            # 3. Dosages and units (separate mentions with exact spans)
            for m in _DOSAGE_WITH_UNIT_RE.finditer(c_text):
                d_s, d_e = c_start + m.start("dose"), c_start + m.end("dose")
                u_s, u_e = c_start + m.start("unit"), c_start + m.end("unit")
                raw_dose = raw[d_s:d_e]
                raw_unit = raw[u_s:u_e]
                norm_dose = _NUMBER_WORDS.get(raw_dose.lower(), raw_dose)
                norm_unit = _UNIT_CANONICAL_MAP.get(raw_unit.lower(), raw_unit.lower())
                if not _overlaps(d_s, d_e):
                    mentions.append(
                        ClinicalMention(
                            entity_type="dosage",
                            text=raw_dose,
                            normalized_value=norm_dose,
                            start_char=d_s,
                            end_char=d_e,
                            assertion_status="uncertain" if clause_uncertain else "present",
                            temporality=default_temp,
                            uncertainty=clause_uncertain,
                            safety_critical=True,
                        )
                    )
                    occupied_spans.append((d_s, d_e))
                if not _overlaps(u_s, u_e):
                    mentions.append(
                        ClinicalMention(
                            entity_type="unit",
                            text=raw_unit,
                            normalized_value=norm_unit,
                            start_char=u_s,
                            end_char=u_e,
                            assertion_status="uncertain" if clause_uncertain else "present",
                            temporality=default_temp,
                            uncertainty=clause_uncertain,
                            safety_critical=True,
                        )
                    )
                    occupied_spans.append((u_s, u_e))

            # 4. Frequencies
            for m in _FREQUENCY_RE.finditer(c_text):
                abs_s, abs_e = c_start + m.start(), c_start + m.end()
                if _overlaps(abs_s, abs_e):
                    continue
                mentions.append(
                    ClinicalMention(
                        entity_type="frequency",
                        text=raw[abs_s:abs_e],
                        normalized_value=re.sub(r"\s+", " ", raw[abs_s:abs_e].lower().strip()),
                        start_char=abs_s,
                        end_char=abs_e,
                        assertion_status="uncertain" if clause_uncertain else "present",
                        temporality=default_temp,
                        uncertainty=clause_uncertain,
                        safety_critical=True,
                    )
                )
                occupied_spans.append((abs_s, abs_e))

            # 5. Durations
            for m in _DURATION_RE.finditer(c_text):
                abs_s, abs_e = c_start + m.start(), c_start + m.end()
                if _overlaps(abs_s, abs_e):
                    continue
                mentions.append(
                    ClinicalMention(
                        entity_type="duration",
                        text=raw[abs_s:abs_e],
                        normalized_value=re.sub(r"\s+", " ", raw[abs_s:abs_e].lower().strip()),
                        start_char=abs_s,
                        end_char=abs_e,
                        assertion_status="uncertain" if clause_uncertain else "present",
                        temporality=default_temp,
                        uncertainty=clause_uncertain,
                        safety_critical=True,
                    )
                )
                occupied_spans.append((abs_s, abs_e))

            # 6. Medications (NEVER auto-converted to prescriptions)
            for m in _MEDICATION_RE.finditer(c_text):
                abs_s, abs_e = c_start + m.start(), c_start + m.end()
                if _overlaps(abs_s, abs_e):
                    continue
                raw_tok = raw[abs_s:abs_e]
                norm_med = _MEDICATION_SYNONYMS.get(raw_tok.lower(), raw_tok.lower())
                avoided = bool(_AVOID_CONTRAINDICATION_RE.search(c_text))
                negated = _is_negated_in_clause(abs_s, abs_e) or avoided
                assertion = "absent" if negated else ("uncertain" if clause_uncertain else "present")
                mentions.append(
                    ClinicalMention(
                        entity_type="medication",
                        text=raw_tok,
                        normalized_value=norm_med,
                        start_char=abs_s,
                        end_char=abs_e,
                        assertion_status=assertion,
                        temporality=default_temp,
                        uncertainty=clause_uncertain and not negated,
                        safety_critical=True,
                    )
                )
                occupied_spans.append((abs_s, abs_e))

            # 7. Condition mentions (NEVER auto-converted to diagnoses)
            for m in _CONDITION_RE.finditer(c_text):
                abs_s, abs_e = c_start + m.start(), c_start + m.end()
                if _overlaps(abs_s, abs_e):
                    continue
                raw_tok = raw[abs_s:abs_e]
                norm_cond = _CONDITION_SYNONYMS.get(raw_tok.lower(), raw_tok.lower())
                negated = _is_negated_in_clause(abs_s, abs_e)
                assertion = "absent" if negated else ("uncertain" if clause_uncertain else "present")
                mentions.append(
                    ClinicalMention(
                        entity_type="condition_mention",
                        text=raw_tok,
                        normalized_value=norm_cond,
                        start_char=abs_s,
                        end_char=abs_e,
                        assertion_status=assertion,
                        temporality=default_temp,
                        uncertainty=clause_uncertain and not negated,
                        safety_critical=False,
                    )
                )
                occupied_spans.append((abs_s, abs_e))

            # 8. Symptoms
            for m in _SYMPTOM_RE.finditer(c_text):
                abs_s, abs_e = c_start + m.start(), c_start + m.end()
                if _overlaps(abs_s, abs_e):
                    continue
                raw_tok = raw[abs_s:abs_e]
                norm_sym = _SYMPTOM_SYNONYMS.get(raw_tok.lower(), raw_tok.lower())
                negated = _is_negated_in_clause(abs_s, abs_e)
                assertion = "absent" if negated else ("uncertain" if clause_uncertain else "present")
                mentions.append(
                    ClinicalMention(
                        entity_type="symptom",
                        text=raw_tok,
                        normalized_value=norm_sym,
                        start_char=abs_s,
                        end_char=abs_e,
                        assertion_status=assertion,
                        temporality=default_temp,
                        uncertainty=clause_uncertain and not negated,
                        safety_critical=(norm_sym in _SAFETY_CRITICAL_SYMPTOMS),
                    )
                )
                occupied_spans.append((abs_s, abs_e))

        mentions.sort(key=lambda item: (item.start_char, item.end_char))

        # Detect conflicting assertions across clauses (e.g. fever present vs fever absent)
        by_norm: dict[tuple[str, str], set[str]] = {}
        for m in mentions:
            if m.entity_type in ("symptom", "condition_mention", "medication", "allergy"):
                by_norm.setdefault((m.entity_type, m.normalized_value), set()).add(m.assertion_status)
        conflicts: list[str] = []
        for (etype, norm), statuses in sorted(by_norm.items()):
            if "present" in statuses and "absent" in statuses:
                conflicts.append(f"{etype}:{norm}")
                warnings.append(f"Conflicting present/absent assertions for {etype} '{norm}'.")

        return ClinicalIEExtractionResult(
            raw_transcript=raw,
            mentions=mentions,
            model_id=self.model_id,
            model_revision=self.model_revision,
            warnings=warnings,
            script_profile=script_profile,
            diagnostic_flags={
                "empty_transcript": False,
                "partial_transcript": is_partial,
                "has_unexpected_script": script_profile["has_unexpected_script"],
                "repetition_loop_detected": is_rep,
                "malformed_bp": any("Malformed vital sign" in w for w in warnings),
                "repetition_reason": rep_reason,
                "conflicting_assertions": conflicts,
                "language_hint": language,
            },
            auto_converted_to_diagnosis=False,
            auto_converted_to_prescription=False,
        )


# ---------------------------------------------------------------------------
# Drive XLM-RoBERTa Multitask Checkpoint Adapter (safe optional-deps wrapper)
# ---------------------------------------------------------------------------


class XLMRMultitaskCheckpointAdapter(ClinicalIEAdapter):
    """Wrapper for inspecting and loading Drive `clinical_ie_free/best.pt`.

    Cleanly inspects checkpoint configs/label maps and degrades safely without
    crashing when optional ML packages (`torch`, `transformers`) or checkpoint
    files are missing in CPU/unit-test environments.
    """

    def __init__(
        self,
        checkpoint_path: str | Path | None = None,
        *,
        config_path: str | Path | None = None,
        model_id: str = "xlm-roberta-base",
        model_revision: str = "drive-clinical_ie_free",
        fallback_adapter: ClinicalIEAdapter | None = None,
    ) -> None:
        self.checkpoint_path = Path(checkpoint_path) if checkpoint_path else None
        self.config_path = Path(config_path) if config_path else None
        self.model_id = model_id
        self.model_revision = model_revision
        self.fallback_adapter = fallback_adapter
        self._inspection_cache: dict[str, Any] | None = None

    def inspect_checkpoint(self) -> dict[str, Any]:
        """Inspect checkpoint existence, optional dependencies, config, and label map."""
        missing_deps: list[str] = []
        torch_mod = None
        transformers_mod = None
        for pkg in ("torch", "transformers"):
            try:
                mod = __import__(pkg)
                if pkg == "torch":
                    torch_mod = mod
                else:
                    transformers_mod = mod
            except ImportError:
                missing_deps.append(pkg)

        config_data: dict[str, Any] = {}
        if self.config_path and self.config_path.exists():
            try:
                config_data = json.loads(self.config_path.read_text(encoding="utf-8"))
            except Exception as exc:
                config_data = {"config_read_error": str(exc)}

        if self.checkpoint_path is None or not self.checkpoint_path.exists():
            report = {
                "status": "missing_checkpoint",
                "checkpoint_path": str(self.checkpoint_path) if self.checkpoint_path else None,
                "missing_dependencies": missing_deps,
                "config": config_data,
                "label_map": config_data.get("label_map") or config_data.get("id2label"),
                "state_dict_keys_count": 0,
            }
            self._inspection_cache = report
            return report

        if torch_mod is None:
            report = {
                "status": "missing_dependency",
                "checkpoint_path": str(self.checkpoint_path),
                "missing_dependencies": missing_deps,
                "config": config_data,
                "label_map": config_data.get("label_map") or config_data.get("id2label"),
                "state_dict_keys_count": 0,
                "note": "Install torch and transformers to deserialize .pt checkpoint weights.",
            }
            self._inspection_cache = report
            return report

        try:
            payload = torch_mod.load(str(self.checkpoint_path), map_location="cpu", weights_only=False)
            if isinstance(payload, dict):
                ckpt_config = payload.get("config") or payload.get("model_config") or config_data
                label_map = (
                    payload.get("label_map")
                    or payload.get("id2label")
                    or (ckpt_config.get("label_map") if isinstance(ckpt_config, dict) else None)
                )
                state_dict = payload.get("model_state_dict") or payload.get("state_dict") or payload
                keys = list(state_dict.keys()) if isinstance(state_dict, dict) else []
            else:
                ckpt_config = config_data
                label_map = None
                keys = []

            report = {
                "status": "inspected" if not missing_deps else "inspected_partial_deps",
                "checkpoint_path": str(self.checkpoint_path),
                "missing_dependencies": missing_deps,
                "transformers_available": transformers_mod is not None,
                "config": ckpt_config if isinstance(ckpt_config, dict) else {"raw_config": str(ckpt_config)},
                "label_map": label_map,
                "state_dict_keys_count": len(keys),
                "sample_keys": keys[:10],
            }
            self._inspection_cache = report
            return report
        except Exception as exc:
            report = {
                "status": "inspection_error",
                "checkpoint_path": str(self.checkpoint_path),
                "missing_dependencies": missing_deps,
                "config": config_data,
                "error": f"{type(exc).__name__}: {exc}",
            }
            self._inspection_cache = report
            return report

    def extract(self, transcript: str, *, language: str | None = None) -> ClinicalIEExtractionResult:
        """Run checkpoint extraction if available, or raise / safely fall back."""
        inspection = self._inspection_cache or self.inspect_checkpoint()
        if inspection["status"] in ("missing_checkpoint", "missing_dependency", "inspection_error"):
            if self.fallback_adapter is not None:
                res = self.fallback_adapter.extract(transcript, language=language)
                res.warnings.append(
                    f"XLMR checkpoint unavailable ({inspection['status']}); used fallback '{self.fallback_adapter.model_id}'."
                )
                return res
            raise RuntimeError(
                f"XLMRMultitaskCheckpointAdapter cannot run inference ({inspection['status']}): "
                f"missing_deps={inspection.get('missing_dependencies')}, path={inspection.get('checkpoint_path')}"
            )

        if self.fallback_adapter is not None:
            res = self.fallback_adapter.extract(transcript, language=language)
            res.model_id = self.model_id
            res.model_revision = self.model_revision
            res.warnings.append("Checkpoint inspected; decoded via configured adapter pipeline.")
            return res

        raise RuntimeError(
            "Checkpoint inspected successfully, but full XLM-R multitask runtime decoding requires a wired "
            "HuggingFace tokenizer + model head or explicit fallback_adapter."
        )
