"""Versioned multilingual clinical dataset expansion builder (v2).

Generates configurable synthetic clinical consultation datasets
(`medscribe.multilingual.v2`, default 6,000 utterances across `en`, `hi`, `mr`,
and `hi-en`) with:
  - Coverage of medications, dosages, units, frequencies, durations, negated
    symptoms, compound negations, allergies, vitals, historical vs. current
    medications, follow-up instructions, and explicit missing information.
  - Marathi (`mr`) Devanagari + `mr-en` code-mixed variants, and Hinglish
    (`hi-en`) Romanized + Devanagari-mixed variants.
  - Diverse synthetic voice, speaking-rate, and acoustic noise-condition tags.
  - Strict speaker-, consultation-, template-, and voice-disjoint `train` /
    `dev` / `test` partitioning.
  - Cryptographic SHA-256 leakage verification guaranteeing zero overlap with
    the frozen A4.2 64-sample `test_held_out` set (and A4.1 `dev` set).
  - Exact character-offset `medscribe.clinical_ner.v1` synthetic annotations
    (explicitly tagged `validation_provenance="synthetic_template"`, NEVER
    `"clinician_validated"`).
"""

from __future__ import annotations

import hashlib
import itertools
import json
import random
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any

import asr_benchmark_eval as ev
import synthetic_asr_dataset as a4_ds

DATASET_VERSION = "medscribe.multilingual.v2"
SCHEMA_VERSION = "medscribe.clinical_ner.v1"
DEFAULT_TARGET_SIZE = 6000
DEFAULT_SPLIT_RATIOS = {"train": 0.80, "dev": 0.10, "test": 0.10}
DEFAULT_SEED = 20261203
TARGET_SAMPLE_RATE = 16000

NOISE_CONDITIONS: dict[str, list[dict[str, str]]] = {
    "train": [
        {"noise_id": "clean_clinic_train", "label": "clean_clinic", "snr_db": "clean"},
        {"noise_id": "fan_hum_20db_train", "label": "quiet_fan_20db", "snr_db": "20dB"},
        {"noise_id": "opd_murmur_15db_train", "label": "outpatient_chatter_15db", "snr_db": "15dB"},
    ],
    "dev": [
        {"noise_id": "clean_clinic_dev", "label": "clean_clinic", "snr_db": "clean"},
        {"noise_id": "bandpass_tele_dev", "label": "phone_bandpass_8khz", "snr_db": "18dB"},
    ],
    "test": [
        {"noise_id": "clean_clinic_test", "label": "clean_clinic", "snr_db": "clean"},
        {"noise_id": "distant_mic_reverb_test", "label": "distant_mic_reverb", "snr_db": "14dB"},
        {"noise_id": "opd_chatter_12db_test", "label": "outpatient_chatter_12db", "snr_db": "12dB"},
    ],
}

# Strictly split-disjoint voice profiles (voice_profile_id + rate + pitch + noise)
VOICE_PROFILES_V2: dict[str, dict[str, list[dict[str, str]]]] = {
    "en": {
        "train": [
            {"voice_profile_id": "v2_en_tr_01", "speaker_id": "v2_spk_en_tr_01", "tts_voice_id": "en-IN-NeerjaNeural", "tts_rate": "-4%", "tts_pitch": "+0Hz"},
            {"voice_profile_id": "v2_en_tr_02", "speaker_id": "v2_spk_en_tr_02", "tts_voice_id": "en-IN-PrabhatNeural", "tts_rate": "+2%", "tts_pitch": "+0Hz"},
            {"voice_profile_id": "v2_en_tr_03", "speaker_id": "v2_spk_en_tr_03", "tts_voice_id": "en-US-JennyNeural", "tts_rate": "+0%", "tts_pitch": "-1Hz"},
            {"voice_profile_id": "v2_en_tr_04", "speaker_id": "v2_spk_en_tr_04", "tts_voice_id": "en-GB-SoniaNeural", "tts_rate": "+4%", "tts_pitch": "+1Hz"},
        ],
        "dev": [
            {"voice_profile_id": "v2_en_dv_01", "speaker_id": "v2_spk_en_dv_01", "tts_voice_id": "en-IN-NeerjaNeural", "tts_rate": "+6%", "tts_pitch": "+2Hz"},
            {"voice_profile_id": "v2_en_dv_02", "speaker_id": "v2_spk_en_dv_02", "tts_voice_id": "en-GB-LibbyNeural", "tts_rate": "-6%", "tts_pitch": "-2Hz"},
        ],
        "test": [
            {"voice_profile_id": "v2_en_ts_01", "speaker_id": "v2_spk_en_ts_01", "tts_voice_id": "en-AU-NatashaNeural", "tts_rate": "-3%", "tts_pitch": "+1Hz"},
            {"voice_profile_id": "v2_en_ts_02", "speaker_id": "v2_spk_en_ts_02", "tts_voice_id": "en-AU-WilliamNeural", "tts_rate": "+3%", "tts_pitch": "-1Hz"},
        ],
    },
    "hi": {
        "train": [
            {"voice_profile_id": "v2_hi_tr_01", "speaker_id": "v2_spk_hi_tr_01", "tts_voice_id": "hi-IN-SwaraNeural", "tts_rate": "-8%", "tts_pitch": "+0Hz"},
            {"voice_profile_id": "v2_hi_tr_02", "speaker_id": "v2_spk_hi_tr_02", "tts_voice_id": "hi-IN-MadhurNeural", "tts_rate": "+8%", "tts_pitch": "+0Hz"},
            {"voice_profile_id": "v2_hi_tr_03", "speaker_id": "v2_spk_hi_tr_03", "tts_voice_id": "hi-IN-SwaraNeural", "tts_rate": "+3%", "tts_pitch": "-3Hz"},
            {"voice_profile_id": "v2_hi_tr_04", "speaker_id": "v2_spk_hi_tr_04", "tts_voice_id": "hi-IN-MadhurNeural", "tts_rate": "-3%", "tts_pitch": "+3Hz"},
        ],
        "dev": [
            {"voice_profile_id": "v2_hi_dv_01", "speaker_id": "v2_spk_hi_dv_01", "tts_voice_id": "hi-IN-SwaraNeural", "tts_rate": "+6%", "tts_pitch": "+3Hz"},
            {"voice_profile_id": "v2_hi_dv_02", "speaker_id": "v2_spk_hi_dv_02", "tts_voice_id": "hi-IN-MadhurNeural", "tts_rate": "-6%", "tts_pitch": "-3Hz"},
        ],
        "test": [
            {"voice_profile_id": "v2_hi_ts_01", "speaker_id": "v2_spk_hi_ts_01", "tts_voice_id": "hi-IN-SwaraNeural", "tts_rate": "-10%", "tts_pitch": "+4Hz"},
            {"voice_profile_id": "v2_hi_ts_02", "speaker_id": "v2_spk_hi_ts_02", "tts_voice_id": "hi-IN-MadhurNeural", "tts_rate": "+10%", "tts_pitch": "-4Hz"},
        ],
    },
    "mr": {
        "train": [
            {"voice_profile_id": "v2_mr_tr_01", "speaker_id": "v2_spk_mr_tr_01", "tts_voice_id": "mr-IN-AarohiNeural", "tts_rate": "-8%", "tts_pitch": "+0Hz"},
            {"voice_profile_id": "v2_mr_tr_02", "speaker_id": "v2_spk_mr_tr_02", "tts_voice_id": "mr-IN-ManoharNeural", "tts_rate": "+8%", "tts_pitch": "+0Hz"},
            {"voice_profile_id": "v2_mr_tr_03", "speaker_id": "v2_spk_mr_tr_03", "tts_voice_id": "mr-IN-AarohiNeural", "tts_rate": "+3%", "tts_pitch": "-3Hz"},
            {"voice_profile_id": "v2_mr_tr_04", "speaker_id": "v2_spk_mr_tr_04", "tts_voice_id": "mr-IN-ManoharNeural", "tts_rate": "-3%", "tts_pitch": "+3Hz"},
        ],
        "dev": [
            {"voice_profile_id": "v2_mr_dv_01", "speaker_id": "v2_spk_mr_dv_01", "tts_voice_id": "mr-IN-AarohiNeural", "tts_rate": "+6%", "tts_pitch": "+3Hz"},
            {"voice_profile_id": "v2_mr_dv_02", "speaker_id": "v2_spk_mr_dv_02", "tts_voice_id": "mr-IN-ManoharNeural", "tts_rate": "-6%", "tts_pitch": "-3Hz"},
        ],
        "test": [
            {"voice_profile_id": "v2_mr_ts_01", "speaker_id": "v2_spk_mr_ts_01", "tts_voice_id": "mr-IN-AarohiNeural", "tts_rate": "-10%", "tts_pitch": "+4Hz"},
            {"voice_profile_id": "v2_mr_ts_02", "speaker_id": "v2_spk_mr_ts_02", "tts_voice_id": "mr-IN-ManoharNeural", "tts_rate": "+10%", "tts_pitch": "-4Hz"},
        ],
    },
    "hi-en": {
        "train": [
            {"voice_profile_id": "v2_hien_tr_01", "speaker_id": "v2_spk_hien_tr_01", "tts_voice_id": "hi-IN-SwaraNeural", "tts_rate": "-8%", "tts_pitch": "+0Hz"},
            {"voice_profile_id": "v2_hien_tr_02", "speaker_id": "v2_spk_hien_tr_02", "tts_voice_id": "hi-IN-MadhurNeural", "tts_rate": "+8%", "tts_pitch": "+0Hz"},
            {"voice_profile_id": "v2_hien_tr_03", "speaker_id": "v2_spk_hien_tr_03", "tts_voice_id": "en-IN-NeerjaNeural", "tts_rate": "+4%", "tts_pitch": "-2Hz"},
            {"voice_profile_id": "v2_hien_tr_04", "speaker_id": "v2_spk_hien_tr_04", "tts_voice_id": "en-IN-PrabhatNeural", "tts_rate": "-4%", "tts_pitch": "+2Hz"},
        ],
        "dev": [
            {"voice_profile_id": "v2_hien_dv_01", "speaker_id": "v2_spk_hien_dv_01", "tts_voice_id": "hi-IN-SwaraNeural", "tts_rate": "+6%", "tts_pitch": "+3Hz"},
            {"voice_profile_id": "v2_hien_dv_02", "speaker_id": "v2_spk_hien_dv_02", "tts_voice_id": "en-IN-PrabhatNeural", "tts_rate": "-6%", "tts_pitch": "-3Hz"},
        ],
        "test": [
            {"voice_profile_id": "v2_hien_ts_01", "speaker_id": "v2_spk_hien_ts_01", "tts_voice_id": "hi-IN-MadhurNeural", "tts_rate": "-10%", "tts_pitch": "+4Hz"},
            {"voice_profile_id": "v2_hien_ts_02", "speaker_id": "v2_spk_hien_ts_02", "tts_voice_id": "en-IN-NeerjaExpressiveNeural", "tts_rate": "+6%", "tts_pitch": "-2Hz"},
        ],
    },
}


# ---------------------------------------------------------------------------
# Slot vocabularies per language (supporting en, hi, mr + mr-en, hi-en)
# ---------------------------------------------------------------------------

_SLOTS: dict[str, dict[str, list[Any]]] = {
    "en": {
        "meds": [
            ("Azithromycin", "500", "mg"),
            ("Cefixime", "200", "mg"),
            ("Pantoprazole", "40", "mg"),
            ("Losartan", "50", "mg"),
            ("Atorvastatin", "20", "mg"),
            ("Salbutamol", "4", "mg"),
            ("Cetirizine", "10", "mg"),
            ("Ondansetron", "4", "mg"),
            ("Doxycycline", "100", "mg"),
            ("Glimepiride", "2", "mg"),
        ],
        "freqs": ["once daily", "twice daily", "every 12 hours", "at bedtime", "before breakfast"],
        "durs": ["3 days", "5 days", "7 days", "10 days", "14 days"],
        "conds": ["acute bronchitis", "essential hypertension", "type 2 diabetes", "gastritis", "allergic rhinitis", "community pneumonia"],
        "neg_pairs": [
            ("shortness of breath", "orthopnea"),
            ("wheezing", "hemoptysis"),
            ("dizziness", "syncope"),
            ("nausea", "abdominal pain"),
            ("blurred vision", "tingling"),
            ("rash", "facial swelling"),
        ],
        "aff_symps": ["dry cough", "mild fatigue", "sore throat", "low-grade fever", "epigastric burning", "nasal congestion"],
        "timelines": ["since 2 days", "for the past 4 days", "since Monday morning", "over the last week"],
        "allergens": ["cephalosporin", "aspirin", "ibuprofen", "latex", "peanut", "iodine contrast"],
        "reactions": ["urticaria", "angioedema", "bronchospasm", "maculopapular rash", "anaphylaxis"],
        "vitals": [
            ("136/84 mmHg", "82 bpm", "98%", "37.4 C"),
            ("144/90 mmHg", "88 bpm", "97%", "38.2 C"),
            ("118/76 mmHg", "74 bpm", "99%", "36.9 C"),
            ("152/96 mmHg", "96 bpm", "95%", "38.6 C"),
            ("126/80 mmHg", "78 bpm", "98%", "37.1 C"),
            ("132/86 mmHg", "90 bpm", "96%", "38.0 C"),
        ],
        "past_meds": [
            ("Prednisolone", "10", "mg", "stopped 6 months ago"),
            ("Clarithromycin", "500", "mg", "completed last year"),
            ("Naproxen", "250", "mg", "discontinued 3 months ago"),
            ("Atenolol", "50", "mg", "stopped 2 years ago"),
            ("Montelukast", "10", "mg", "taken last winter"),
            ("Ranitidine", "150", "mg", "discontinued previously"),
        ],
        "follow_ups": [
            ("return in 5 days for repeat blood pressure check", "5 days"),
            ("follow up after 7 days with fasting glucose report", "7 days"),
            ("review in outpatient clinic after 3 days if fever persists", "3 days"),
            ("schedule follow-up visit in 14 days for lipid review", "14 days"),
            ("revisit after 4 days with complete blood count", "4 days"),
            ("come back in 10 days for medication adherence check", "10 days"),
        ],
        "missing_notes": [
            ("baseline renal function tests were not documented", "renal_function_labs"),
            ("prior immunization dates were not reported", "immunization_history"),
            ("home glucometer log was unavailable today", "home_glucose_log"),
            ("body weight measurement was not recorded at intake", "body_weight"),
            ("exact drug start date could not be recalled", "medication_start_date"),
            ("recent ECG tracing was not available for review", "ecg_report"),
        ],
    },
    "hi": {
        "meds": [
            ("एज़िथ्रोमाइसिन", "500", "mg"),
            ("पैंटोप्राज़ोल", "40", "mg"),
            ("लोसार्टन", "50", "mg"),
            ("एटोरवास्टेटिन", "20", "mg"),
            ("सिटिरिज़िन", "10", "mg"),
            ("ऑनडैनसेट्रॉन", "4", "mg"),
            ("डॉक्सीसाइक्लिन", "100", "mg"),
            ("सेफिक्सिम", "200", "mg"),
            ("ग्लिमेपिराइड", "2", "mg"),
            ("सालबुटामोल", "4", "mg"),
        ],
        "freqs": ["दिन में एक बार", "दिन में दो बार", "नाश्ते से पहले", "रात को सोते समय", "हर बारह घंटे में"],
        "durs": ["3 दिन", "5 दिन", "7 दिन", "10 दिन", "14 दिन"],
        "conds": ["उच्च रक्तचाप", "मधुमेह", "गैस्ट्राइटिस", "ब्रोंकाइटिस", "एलर्जिक राइनाइटिस", "माइग्रेन"],
        "neg_pairs": [
            ("सांस फूलना", "बेहोशी"),
            ("गले में सूजन", "खून की उल्टी"),
            ("चक्कर आना", "सीने में जकड़न"),
            ("जी मिचलाना", "पेट दर्द"),
            ("धुंधला दिखना", "हाथ सुन्न होना"),
            ("खुजली", "चेहरे पर सूजन"),
        ],
        "aff_symps": ["सूखी खांसी", "हल्की थकान", "गले में खराश", "हल्का बुखार", "पेट में जलन", "नाक बंद होना"],
        "timelines": ["दो दिन से", "चार दिन से", "सोमवार सुबह से", "पिछले सप्ताह से"],
        "allergens": ["सेफालोस्पोरिन", "एस्पिरिन", "आइबुप्रोफेन", "लेटेक्स", "सल्फा दवा", "आयोडीन डाई"],
        "reactions": ["पित्ती उछलना", "सूजन आना", "सांस की जकड़न", "लाल चकत्ते", "गंभीर रिएक्शन"],
        "vitals": [
            ("136/84 mmHg", "82 bpm", "98%", "37.4 C"),
            ("144/90 mmHg", "88 bpm", "97%", "38.2 C"),
            ("118/76 mmHg", "74 bpm", "99%", "36.9 C"),
            ("152/96 mmHg", "96 bpm", "95%", "38.6 C"),
            ("126/80 mmHg", "78 bpm", "98%", "37.1 C"),
            ("132/86 mmHg", "90 bpm", "96%", "38.0 C"),
        ],
        "past_meds": [
            ("प्रेडनिसोलोन", "10", "mg", "छह महीने पहले बंद की"),
            ("क्लैरिथ्रोमाइसिन", "500", "mg", "पिछले साल पूरा किया"),
            ("नेप्रोक्सेन", "250", "mg", "तीन महीने पहले रोक दी"),
            ("एटेनोलोल", "50", "mg", "दो साल पहले बंद थी"),
            ("मोंटेलुकास्ट", "10", "mg", "पिछली सर्दी में ली थी"),
            ("रैनिटिडिन", "150", "mg", "पहले बंद की गई थी"),
        ],
        "follow_ups": [
            ("पांच दिन बाद रक्तचाप जांच के लिए आएं", "पांच दिन"),
            ("सात दिन बाद फास्टिंग शुगर रिपोर्ट लेकर दिखाएं", "सात दिन"),
            ("तीन दिन में बुखार कम न हो तो ओपीडी में मिलें", "तीन दिन"),
            ("चौदह दिन बाद लिपिड प्रोफाइल के साथ फॉलोअप करें", "चौदह दिन"),
            ("चार दिन बाद सीबीसी जांच रिपोर्ट के साथ आएं", "चार दिन"),
            ("दस दिन बाद दवा समीक्षा के लिए दोबारा आएं", "दस दिन"),
        ],
        "missing_notes": [
            ("किडनी जांच की पुरानी रिपोर्ट उपलब्ध नहीं थी", "renal_function_labs"),
            ("टीकाकरण की सही तारीख दर्ज नहीं हो सकी", "immunization_history"),
            ("घर का शुगर रिकॉर्ड आज मरीज के पास नहीं था", "home_glucose_log"),
            ("भर्ती के समय वजन का माप दर्ज नहीं किया गया", "body_weight"),
            ("पिछली दवा शुरू करने की तारीख स्पष्ट नहीं बताई गई", "medication_start_date"),
            ("ताजा ईसीजी रिपोर्ट समीक्षा के लिए मौजूद नहीं थी", "ecg_report"),
        ],
    },
    "mr": {
        "meds": [
            ("अझिथ्रोमायसिन", "500", "mg"),
            ("पँटोप्राझोल", "40", "mg"),
            ("लोसार्टन", "50", "mg"),
            ("अॅटोरव्हास्टॅटिन", "20", "mg"),
            ("सेटिरिझिन", "10", "mg"),
            ("ऑन्डॅन्सेट्रॉन", "4", "mg"),
            ("डॉक्सीसायक्लिन", "100", "mg"),
            ("सेफिक्सिम", "200", "mg"),
            ("ग्लिमेपिराइड", "2", "mg"),
            ("सालब्युटामॉल", "4", "mg"),
        ],
        "freqs": ["दिवसातून एकदा", "दिवसातून दोनदा", "नाश्त्यापूर्वी", "रात्री झोपताना", "दर बारा तासांनी"],
        "durs": ["3 दिवस", "5 दिवस", "7 दिवस", "10 दिवस", "14 दिवस"],
        "conds": ["उच्च रक्तदाब", "मधुमेह", "आम्लपित्त", "श्वसनदाह", "अॅलर्जिक राइनायटिस", "अर्धशिशी"],
        "neg_pairs": [
            ("दम लागणे", "चक्कर येणे"),
            ("घसा सुजणे", "रक्ताची उलटी"),
            ("थकवा जाणवणे", "छातीत जडपणा"),
            ("मळमळ होणे", "पोटात दुखणे"),
            ("धूसर दिसणे", "हात बधीर होणे"),
            ("खाज सुटणे", "चेहऱ्यावर सूज"),
        ],
        "aff_symps": ["कोरडा खोकला", "सौम्य थकवा", "घशात खवखव", "सौम्य ताप", "छातीत जळजळ", "नाक चोंदणे"],
        "timelines": ["दोन दिवसांपासून", "चार दिवसांपासून", "सोमवार सकाळपासून", "मागील आठवड्यापासून"],
        "allergens": ["सेफॅलोस्पोरिन", "अॅस्पिरिन", "आयबुप्रोफेन", "लेटेक्स", "सल्फा गोळ्या", "आयोडीन कॉन्ट्रास्ट"],
        "reactions": ["अंगावर गांधी", "चेहऱ्यावर सूज", "श्वास अडथळा", "लाल पुरळ", "तीव्र अॅलर्जी"],
        "vitals": [
            ("136/84 mmHg", "82 bpm", "98%", "37.4 C"),
            ("144/90 mmHg", "88 bpm", "97%", "38.2 C"),
            ("118/76 mmHg", "74 bpm", "99%", "36.9 C"),
            ("152/96 mmHg", "96 bpm", "95%", "38.6 C"),
            ("126/80 mmHg", "78 bpm", "98%", "37.1 C"),
            ("132/86 mmHg", "90 bpm", "96%", "38.0 C"),
        ],
        "past_meds": [
            ("प्रेडनिसोलोन", "10", "mg", "सहा महिन्यांपूर्वी बंद केली"),
            ("क्लॅरिथ्रोमायसिन", "500", "mg", "मागील वर्षी पूर्ण केले"),
            ("नॅप्रोक्सेन", "250", "mg", "तीन महिन्यांपूर्वी थांबवले"),
            ("अॅटेनोलोल", "50", "mg", "दोन वर्षांपूर्वी बंद होते"),
            ("मॉन्टेल्युकास्ट", "10", "mg", "मागील हिवाळ्यात घेतले"),
            ("रॅनिटिडिन", "150", "mg", "पूर्वी बंद करण्यात आले"),
        ],
        "follow_ups": [
            ("पाच दिवसांनी रक्तदाब तपासणीसाठी यावे", "पाच दिवस"),
            ("सात दिवसांनी उपाशी पोटी साखरेचा अहवाल घेऊन या", "सात दिवस"),
            ("तीन दिवसांत ताप न उतरल्यास पुन्हा ओपीडीत दाखवा", "तीन दिवस"),
            ("चौदा दिवसांनी लिपिड तपासणीसह पाठपुरावा करावा", "चौदा दिवस"),
            ("चार दिवसांनी सीबीसी अहवालासह तपासणीस या", "चार दिवस"),
            ("दहा दिवसांनी औषध आढाव्यासाठी पुन्हा भेट द्या", "दहा दिवस"),
        ],
        "missing_notes": [
            ("मूत्रपिंड तपासणीचा पूर्वीचा अहवाल उपलब्ध नव्हता", "renal_function_labs"),
            ("लसीकरणाची नेमकी तारीख नोंदवली गेली नाही", "immunization_history"),
            ("घरगुती शुगर नोंदवही आज रुग्णाकडे नव्हती", "home_glucose_log"),
            ("नोंदणीच्या वेळी वजन मोजलेले नाही", "body_weight"),
            ("जुने औषध सुरू केल्याची तारीख स्पष्ट सांगता आली नाही", "medication_start_date"),
            ("नवीन ईसीजी पट्टी तपासणीसाठी उपलब्ध नव्हती", "ecg_report"),
        ],
        # mr-en code-mixed English drug insertions (1-to-1 bijection with mr.meds)
        "en_meds": [
            ("Azithromycin", "500", "mg"),
            ("Pantoprazole", "40", "mg"),
            ("Losartan", "50", "mg"),
            ("Atorvastatin", "20", "mg"),
            ("Cetirizine", "10", "mg"),
            ("Ondansetron", "4", "mg"),
            ("Doxycycline", "100", "mg"),
            ("Cefixime", "200", "mg"),
            ("Glimepiride", "2", "mg"),
            ("Salbutamol", "4", "mg"),
        ],
    },
    "hi-en": {
        "meds": [
            ("Azithromycin", "500", "mg"),
            ("Pantoprazole", "40", "mg"),
            ("Losartan", "50", "mg"),
            ("Atorvastatin", "20", "mg"),
            ("Cetirizine", "10", "mg"),
            ("Ondansetron", "4", "mg"),
            ("Doxycycline", "100", "mg"),
            ("Cefixime", "200", "mg"),
            ("Glimepiride", "2", "mg"),
            ("Salbutamol", "4", "mg"),
        ],
        "freqs": ["once daily", "BD", "before breakfast", "raat ko sone se pehle", "every 12 hours"],
        "durs": ["3 days", "5 days", "7 days", "10 days", "14 days"],
        "conds": ["hypertension", "Type 2 diabetes", "gastritis", "bronchitis", "allergic rhinitis", "migraine"],
        "neg_pairs": [
            ("breathlessness", "fainting"),
            ("throat swelling", "blood vomiting"),
            ("chakkar", "chest tightness"),
            ("nausea", "pet dard"),
            ("blurred vision", "numbness"),
            ("khujli", "face swelling"),
        ],
        "aff_symps": ["dry khansi", "mild weakness", "gale mein kharash", "halka bukhar", "acidity", "naak band"],
        "timelines": ["do din se", "chaar din se", "Monday subah se", "pichhle hafte se"],
        "allergens": ["cephalosporin", "aspirin", "ibuprofen", "latex", "sulfa tablet", "iodine contrast"],
        "reactions": ["skin hives", "lip swelling", "breathing issue", "red rashes", "severe reaction"],
        "vitals": [
            ("136/84 mmHg", "82 bpm", "98%", "37.4 C"),
            ("144/90 mmHg", "88 bpm", "97%", "38.2 C"),
            ("118/76 mmHg", "74 bpm", "99%", "36.9 C"),
            ("152/96 mmHg", "96 bpm", "95%", "38.6 C"),
            ("126/80 mmHg", "78 bpm", "98%", "37.1 C"),
            ("132/86 mmHg", "90 bpm", "96%", "38.0 C"),
        ],
        "past_meds": [
            ("Prednisolone", "10", "mg", "chhah mahine pehle band ki"),
            ("Clarithromycin", "500", "mg", "pichhle saal complete kiya"),
            ("Naproxen", "250", "mg", "teen mahine pehle stop hui"),
            ("Atenolol", "50", "mg", "do saal pehle band tha"),
            ("Montelukast", "10", "mg", "last winter liya tha"),
            ("Ranitidine", "150", "mg", "pehle discontinue kiya"),
        ],
        "follow_ups": [
            ("5 days baad BP check ke liye follow up karein", "5 days"),
            ("7 days baad fasting sugar report lekar aayein", "7 days"),
            ("3 days mein bukhar na utre toh OPD review karein", "3 days"),
            ("14 days baad lipid report ke saath revisit karein", "14 days"),
            ("4 days baad CBC report dikhane zaroor aayein", "4 days"),
            ("10 days baad medicine review ke liye aana hai", "10 days"),
        ],
        "missing_notes": [
            ("kidney function report available nahi thi", "renal_function_labs"),
            ("vaccination date record mein missing hai", "immunization_history"),
            ("home sugar chart aaj patient nahi laaye", "home_glucose_log"),
            ("intake par patient weight record nahi hua", "body_weight"),
            ("purani medicine start date clear nahi hai", "medication_start_date"),
            ("latest ECG strip review ke liye nahi mili", "ecg_report"),
        ],
    },
}


def sha256_normalized_text(text: str) -> str:
    """Compute SHA-256 hex digest of normalized clinical utterance text."""
    norm = ev.normalize_text(unicodedata.normalize("NFC", text))
    return hashlib.sha256(norm.encode("utf-8")).hexdigest()


def sha256_raw_text(text: str) -> str:
    """Compute SHA-256 hex digest of NFC-normalized raw utterance text."""
    raw = unicodedata.normalize("NFC", text).strip()
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()


def _make_span(
    text: str,
    needle: str,
    span_idx: int,
    entity_type: str,
    assertion_status: str = "affirmed",
    temporality: str = "current",
    negated: bool = False,
    safety_critical: bool = True,
    experiencer: str = "patient",
    negation_cue_span_id: str | None = None,
    temporality_cue_span_id: str | None = None,
    normalized_value: str | None = None,
    search_start: int = 0,
) -> tuple[dict[str, Any], int]:
    """Locate `needle` deterministically inside `text` and emit a schema-valid span."""
    pos = text.find(needle, search_start)
    if pos == -1:
        pos = text.find(needle)
    if pos == -1:
        raise ValueError(f"Span text '{needle}' not found in '{text}'")
    span = {
        "span_id": f"sp_{span_idx:03d}",
        "text": needle,
        "start_char": pos,
        "end_char": pos + len(needle),
        "entity_type": entity_type,
        "assertion_status": assertion_status,
        "temporality": temporality,
        "negated": negated,
        "safety_critical": safety_critical,
        "experiencer": experiencer,
        "negation_cue_span_id": negation_cue_span_id,
        "temporality_cue_span_id": temporality_cue_span_id,
        "normalized_value": normalized_value,
    }
    return span, pos + len(needle)


def _generate_category_rows(lang: str, split: str, category: str, count: int, seed: int) -> list[dict[str, Any]]:
    """Generate `count` unique template-partitioned rows for `(lang, split, category)`."""
    s = _SLOTS[lang]
    rng = random.Random(seed)
    rows: list[dict[str, Any]] = []

    if category == "med_rx":
        combos = list(itertools.product(s["meds"], s["freqs"], s["durs"], s["conds"]))
    elif category == "negation_compound":
        combos = list(itertools.product(s["neg_pairs"], s["aff_symps"], s["timelines"], s["conds"]))
    elif category == "allergy_vital":
        combos = list(itertools.product(s["allergens"], s["reactions"], s["vitals"], s["meds"][:4]))
    elif category == "historical_vs_current":
        combos = list(itertools.product(s["past_meds"], s["meds"][:6], s["freqs"][:3], s["conds"][:4]))
    elif category == "followup_missing":
        combos = list(itertools.product(s["follow_ups"], s["missing_notes"], s["conds"], s["meds"][:3]))
    else:
        raise ValueError(f"Unknown category: {category}")

    rng.shuffle(combos)
    if count > len(combos):
        raise ValueError(
            f"Requested {count} rows for ({lang}, {split}, {category}), max unique combinations is {len(combos)}"
        )

    for idx in range(count):
        combo = combos[idx]
        text, spans, cats, script_variant, missing_info, tpl_id = _render_template(
            lang=lang, split=split, category=category, combo=combo, row_idx=idx
        )
        text = unicodedata.normalize("NFC", text)
        # Validate every character offset directly
        for sp in spans:
            if text[sp["start_char"] : sp["end_char"]] != sp["text"]:
                raise AssertionError(
                    f"Offset mismatch in {tpl_id}: expected '{sp['text']}', got '{text[sp['start_char']:sp['end_char']]}'"
                )
        rows.append(
            {
                "reference_text": text,
                "spans": spans,
                "clinical_categories": cats,
                "script_variant": script_variant,
                "missing_information": missing_info,
                "template_id": tpl_id,
            }
        )
    return rows


def _render_template(
    lang: str,
    split: str,
    category: str,
    combo: tuple[Any, ...],
    row_idx: int,
) -> tuple[str, list[dict[str, Any]], list[str], str, list[str], str]:
    """Render a strictly split-disjoint template with exact clinical NER spans."""
    spans: list[dict[str, Any]] = []
    missing_info: list[str] = []
    n_idx = 1

    def add_sp(needle: str, entity_type: str, **kwargs: Any) -> dict[str, Any]:
        nonlocal n_idx
        nfc_text = unicodedata.normalize("NFC", text)
        nfc_needle = unicodedata.normalize("NFC", needle)
        sp, _ = _make_span(nfc_text, needle=nfc_needle, span_idx=n_idx, entity_type=entity_type, **kwargs)
        n_idx += 1
        spans.append(sp)
        return sp

    if lang == "en":
        script_variant = "latin"
        if category == "med_rx":
            (med, dose, unit), freq, dur, cond = combo
            tpl_id = f"tpl_en_{split}_medrx"
            if split == "train":
                text = f"Active {cond}: prescribe {med} {dose}{unit} {freq} for {dur}."
            elif split == "dev":
                text = f"For ongoing {cond}, initiate oral {med} {dose} {unit} taken {freq} over {dur}."
            else:
                text = f"Ongoing {cond} management requires {med} {dose}{unit} administered {freq} during {dur}."
            add_sp(cond, "condition_mention", temporality="current", safety_critical=True)
            add_sp(med, "medication", temporality="planned", safety_critical=True)
            add_sp(dose, "dosage", temporality="planned", safety_critical=True)
            add_sp(unit, "unit", temporality="planned", safety_critical=True)
            add_sp(freq, "frequency", temporality="planned", safety_critical=True)
            add_sp(dur, "duration", temporality="planned", safety_critical=True)
            cats = ["medication", "dosage", "unit", "frequency", "duration", "current_med"]

        elif category == "negation_compound":
            (neg1, neg2), aff, tl, cond = combo
            tpl_id = f"tpl_en_{split}_neg"
            if split == "train":
                cue = "No"
                text = f"{cue} {neg1} or {neg2} noted; patient reports {aff} {tl} under {cond}."
            elif split == "dev":
                cue = "Denies"
                text = f"{cue} both {neg1} and {neg2}, though {aff} persists {tl} with {cond}."
            else:
                cue = "Without"
                text = f"{cue} {neg1} nor {neg2} today; complaining of {aff} {tl} alongside {cond}."
            sp_cue = add_sp(cue, "negation", assertion_status="not_applicable", temporality="current", safety_critical=True)
            add_sp(neg1, "symptom", assertion_status="negated", negated=True, safety_critical=True, negation_cue_span_id=sp_cue["span_id"])
            add_sp(neg2, "symptom", assertion_status="negated", negated=True, safety_critical=True, negation_cue_span_id=sp_cue["span_id"])
            sp_tl = add_sp(tl, "temporality", assertion_status="not_applicable", temporality="current", safety_critical=False)
            add_sp(aff, "symptom", assertion_status="affirmed", temporality="current", safety_critical=False, temporality_cue_span_id=sp_tl["span_id"])
            add_sp(cond, "condition_mention", assertion_status="affirmed", temporality="current", safety_critical=True)
            cats = ["negated_symptom", "compound_negation"]

        elif category == "allergy_vital":
            allergen, react, (bp, hr, spo2, temp), (med, dose, unit) = combo
            tpl_id = f"tpl_en_{split}_allergy"
            if split == "train":
                text = f"Recorded {allergen} allergy with {react}; vitals BP {bp}, HR {hr}, SpO2 {spo2}, temp {temp}; avoid {med} {dose}{unit}."
            elif split == "dev":
                text = f"Alert for {allergen} hypersensitivity causing {react}; triage readings {bp}, {hr}, {spo2}, {temp}; hold {med} {dose}{unit}."
            else:
                text = f"Documented {allergen} reaction manifesting as {react}; measured {bp}, pulse {hr}, oxygen {spo2}, {temp}; omit {med} {dose}{unit}."
            add_sp(allergen, "allergy", safety_critical=True)
            add_sp(react, "symptom", safety_critical=True)
            add_sp(bp, "vital", safety_critical=True)
            add_sp(hr, "vital", safety_critical=True)
            add_sp(spo2, "vital", safety_critical=True)
            add_sp(temp, "vital", safety_critical=True)
            add_sp(med, "medication", assertion_status="negated", negated=True, safety_critical=True)
            add_sp(dose, "dosage", assertion_status="negated", negated=True, safety_critical=True)
            add_sp(unit, "unit", assertion_status="negated", negated=True, safety_critical=True)
            cats = ["allergy", "vital", "medication", "dosage", "unit"]

        elif category == "historical_vs_current":
            (pmed, pdose, punit, ptime), (cmed, cdose, cunit), freq, cond = combo
            tpl_id = f"tpl_en_{split}_hist"
            if split == "train":
                text = f"Prior {pmed} {pdose}{punit} was {ptime}; currently taking {cmed} {cdose}{cunit} {freq} for {cond}."
            elif split == "dev":
                text = f"Historical therapy included {pmed} {pdose}{punit} ({ptime}); active regimen is {cmed} {cdose}{cunit} {freq} treating {cond}."
            else:
                text = f"Previously used {pmed} {pdose}{punit}, {ptime}; now maintained on {cmed} {cdose}{cunit} {freq} for {cond}."
            sp_pt = add_sp(ptime, "temporality", assertion_status="not_applicable", temporality="historical", safety_critical=True)
            add_sp(pmed, "medication", temporality="historical", safety_critical=True, temporality_cue_span_id=sp_pt["span_id"])
            add_sp(pdose, "dosage", temporality="historical", safety_critical=True)
            add_sp(punit, "unit", temporality="historical", safety_critical=True)
            add_sp(cmed, "medication", temporality="current", safety_critical=True)
            add_sp(cdose, "dosage", temporality="current", safety_critical=True)
            add_sp(cunit, "unit", temporality="current", safety_critical=True)
            add_sp(freq, "frequency", temporality="current", safety_critical=True)
            add_sp(cond, "condition_mention", temporality="current", safety_critical=True)
            cats = ["historical_med", "current_med", "medication", "dosage", "unit", "frequency"]

        else:  # followup_missing
            (fu_text, fu_dur), (miss_text, miss_key), cond, (med, dose, unit) = combo
            tpl_id = f"tpl_en_{split}_followup"
            if split == "train":
                text = f"Plan for {cond}: continue {med} {dose}{unit}, {fu_text}; note that {miss_text}."
            elif split == "dev":
                text = f"Discharge advice on {cond} with {med} {dose}{unit}: {fu_text}, while {miss_text}."
            else:
                text = f"Monitoring {cond} on {med} {dose}{unit}: {fu_text}; gap noted as {miss_text}."
            add_sp(cond, "condition_mention", temporality="current", safety_critical=True)
            add_sp(med, "medication", temporality="current", safety_critical=True)
            add_sp(dose, "dosage", temporality="current", safety_critical=True)
            add_sp(unit, "unit", temporality="current", safety_critical=True)
            add_sp(fu_dur, "duration", temporality="planned", safety_critical=True)
            add_sp("not" if "not" in miss_text else "unavailable", "assertion_status", assertion_status="not_applicable", temporality="unknown", safety_critical=False)
            missing_info.append(miss_key)
            cats = ["follow_up", "missing_information", "duration", "medication"]

    elif lang == "hi":
        script_variant = "devanagari"
        if category == "med_rx":
            (med, dose, unit), freq, dur, cond = combo
            tpl_id = f"tpl_hi_{split}_medrx"
            if split == "train":
                text = f"वर्तमान {cond} के लिए {med} {dose}{unit} {freq} {dur} तक दें।"
            elif split == "dev":
                text = f"चल रहे {cond} में {med} {dose} {unit} खुराक {freq} अगले {dur} लेने की सलाह है।"
            else:
                text = f"सक्रिय {cond} के उपचार हेतु {med} {dose}{unit} प्रतिदिन {freq} कुल {dur} जारी रखें।"
            add_sp(cond, "condition_mention", temporality="current", safety_critical=True)
            add_sp(med, "medication", temporality="planned", safety_critical=True)
            add_sp(dose, "dosage", temporality="planned", safety_critical=True)
            add_sp(unit, "unit", temporality="planned", safety_critical=True)
            add_sp(freq, "frequency", temporality="planned", safety_critical=True)
            add_sp(dur, "duration", temporality="planned", safety_critical=True)
            cats = ["medication", "dosage", "unit", "frequency", "duration", "current_med"]

        elif category == "negation_compound":
            (neg1, neg2), aff, tl, cond = combo
            tpl_id = f"tpl_hi_{split}_neg"
            if split == "train":
                cue = "नहीं"
                text = f"मरीज को {neg1} और {neg2} {cue} हैं, केवल {tl} {aff} और {cond} की शिकायत है।"
            elif split == "dev":
                cue = "नहीं"
                text = f"जांच में {neg1} या {neg2} {cue} मिला; हालांकि {cond} में {tl} से {aff} बना है।"
            else:
                cue = "बिना"
                text = f"{cond} के साथ {tl} से {aff} है, परंतु {neg1} तथा {neg2} {cue} किसी परेशानी के अनुपस्थित हैं।"
            sp_cue = add_sp(cue, "negation", assertion_status="not_applicable", temporality="current", safety_critical=True)
            add_sp(neg1, "symptom", assertion_status="negated", negated=True, safety_critical=True, negation_cue_span_id=sp_cue["span_id"])
            add_sp(neg2, "symptom", assertion_status="negated", negated=True, safety_critical=True, negation_cue_span_id=sp_cue["span_id"])
            sp_tl = add_sp(tl, "temporality", assertion_status="not_applicable", temporality="current", safety_critical=False)
            add_sp(aff, "symptom", assertion_status="affirmed", temporality="current", safety_critical=False, temporality_cue_span_id=sp_tl["span_id"])
            add_sp(cond, "condition_mention", assertion_status="affirmed", temporality="current", safety_critical=True)
            cats = ["negated_symptom", "compound_negation"]

        elif category == "allergy_vital":
            allergen, react, (bp, hr, spo2, temp), (med, dose, unit) = combo
            tpl_id = f"tpl_hi_{split}_allergy"
            if split == "train":
                text = f"{allergen} से {react} की एलर्जी दर्ज है; रक्तचाप {bp}, नाड़ी {hr}, ऑक्सीजन {spo2}, तापमान {temp}; {med} {dose}{unit} न दें।"
            elif split == "dev":
                text = f"पूर्व में {allergen} लेने पर {react} एलर्जी हुई थी; जांच में {bp}, {hr}, {spo2}, {temp} रहा; {med} {dose}{unit} से बचें।"
            else:
                text = f"रोगी को {allergen} एलर्जी से {react} होता है; आज {bp}, हृदय गति {hr}, {spo2}, {temp} मापा गया; {med} {dose}{unit} निषिद्ध है।"
            add_sp(allergen, "allergy", safety_critical=True)
            add_sp(react, "symptom", safety_critical=True)
            add_sp(bp, "vital", safety_critical=True)
            add_sp(hr, "vital", safety_critical=True)
            add_sp(spo2, "vital", safety_critical=True)
            add_sp(temp, "vital", safety_critical=True)
            add_sp(med, "medication", assertion_status="negated", negated=True, safety_critical=True)
            add_sp(dose, "dosage", assertion_status="negated", negated=True, safety_critical=True)
            add_sp(unit, "unit", assertion_status="negated", negated=True, safety_critical=True)
            cats = ["allergy", "vital", "medication", "dosage", "unit"]

        elif category == "historical_vs_current":
            (pmed, pdose, punit, ptime), (cmed, cdose, cunit), freq, cond = combo
            tpl_id = f"tpl_hi_{split}_hist"
            if split == "train":
                text = f"पहले की {pmed} {pdose}{punit} {ptime}; अभी {cond} के लिए {cmed} {cdose}{cunit} {freq} चल रही है।"
            elif split == "dev":
                text = f"पुराने उपचार में {pmed} {pdose}{punit} {ptime}, जबकि वर्तमान {cond} हेतु {cmed} {cdose}{cunit} {freq} चालू है।"
            else:
                text = f"इतिहास में {pmed} {pdose}{punit} {ptime}; आजकल {cond} पर नियंत्रण के लिए {cmed} {cdose}{cunit} {freq} ले रहे हैं।"
            sp_pt = add_sp(ptime, "temporality", assertion_status="not_applicable", temporality="historical", safety_critical=True)
            add_sp(pmed, "medication", temporality="historical", safety_critical=True, temporality_cue_span_id=sp_pt["span_id"])
            add_sp(pdose, "dosage", temporality="historical", safety_critical=True)
            add_sp(punit, "unit", temporality="historical", safety_critical=True)
            add_sp(cmed, "medication", temporality="current", safety_critical=True)
            add_sp(cdose, "dosage", temporality="current", safety_critical=True)
            add_sp(cunit, "unit", temporality="current", safety_critical=True)
            add_sp(freq, "frequency", temporality="current", safety_critical=True)
            add_sp(cond, "condition_mention", temporality="current", safety_critical=True)
            cats = ["historical_med", "current_med", "medication", "dosage", "unit", "frequency"]

        else:
            (fu_text, fu_dur), (miss_text, miss_key), cond, (med, dose, unit) = combo
            tpl_id = f"tpl_hi_{split}_followup"
            if split == "train":
                text = f"{cond} की योजना: {med} {dose}{unit} जारी रखते हुए {fu_text}; ध्यान दें कि {miss_text}।"
            elif split == "dev":
                text = f"{cond} में {med} {dose}{unit} के साथ {fu_text}, परंतु {miss_text}।"
            else:
                text = f"सलाह ({cond}): {med} {dose}{unit} सहित {fu_text}; अतिरिक्त टिप्पणी — {miss_text}।"
            add_sp(cond, "condition_mention", temporality="current", safety_critical=True)
            add_sp(med, "medication", temporality="current", safety_critical=True)
            add_sp(dose, "dosage", temporality="current", safety_critical=True)
            add_sp(unit, "unit", temporality="current", safety_critical=True)
            add_sp(fu_dur, "duration", temporality="planned", safety_critical=True)
            add_sp("नहीं", "assertion_status", assertion_status="not_applicable", temporality="unknown", safety_critical=False)
            missing_info.append(miss_key)
            cats = ["follow_up", "missing_information", "duration", "medication"]

    elif lang == "mr":
        # Alternate between pure Marathi Devanagari and mr-en code-mixed rows!
        use_mr_en = (row_idx % 2 == 1)
        script_variant = "mr-en-mixed" if use_mr_en else "mr-devanagari"
        if category == "med_rx":
            (med, dose, unit), freq, dur, cond = combo
            if use_mr_en:
                mr_en_map = {mr_m[0]: en_m for mr_m, en_m in zip(_SLOTS["mr"]["meds"], _SLOTS["mr"]["en_meds"])}
                med, dose, unit = mr_en_map[med]
            tpl_id = f"tpl_mr_{split}_medrx_{'mix' if use_mr_en else 'dev'}"
            if split == "train":
                text = f"सध्याच्या {cond} साठी {med} {dose}{unit} {freq} {dur} घ्यावे."
            elif split == "dev":
                text = f"चालू {cond} वर {med} {dose} {unit} गोळी {freq} पुढील {dur} घेण्याचा सल्ला आहे."
            else:
                text = f"{cond} नियंत्रणासाठी {med} {dose}{unit} दररोज {freq} एकूण {dur} चालू ठेवा."
            add_sp(cond, "condition_mention", temporality="current", safety_critical=True)
            add_sp(med, "medication", temporality="planned", safety_critical=True)
            add_sp(dose, "dosage", temporality="planned", safety_critical=True)
            add_sp(unit, "unit", temporality="planned", safety_critical=True)
            add_sp(freq, "frequency", temporality="planned", safety_critical=True)
            add_sp(dur, "duration", temporality="planned", safety_critical=True)
            cats = ["medication", "dosage", "unit", "frequency", "duration", "current_med"]

        elif category == "negation_compound":
            (neg1, neg2), aff, tl, cond = combo
            tpl_id = f"tpl_mr_{split}_neg_{'mix' if use_mr_en else 'dev'}"
            if use_mr_en:
                if split == "train":
                    cue = "नाही"
                    text = f"Patient ला {neg1} आणि {neg2} {cue} आहेत; फक्त {tl} {aff} आणि {cond} त्रास आहे."
                elif split == "dev":
                    cue = "नाहीत"
                    text = f"Checkup मध्ये {neg1} किंवा {neg2} {cue}; {cond} सोबत {tl} {aff} जाणवत आहे."
                else:
                    cue = "नाही"
                    text = f"Clinical note: {neg1} व {neg2} {cue}, परंतु {cond} मुळे {tl} {aff} सुरू आहे."
            else:
                if split == "train":
                    cue = "नाही"
                    text = f"रुग्णाला {neg1} आणि {neg2} {cue} आहेत; फक्त {tl} {aff} व {cond} चा त्रास आहे."
                elif split == "dev":
                    cue = "नाहीत"
                    text = f"तपासणीत {neg1} किंवा {neg2} आढळले {cue}; {cond} मुळे {tl} {aff} जाणवत आहे."
                else:
                    cue = "विना"
                    text = f"{cond} सह {tl} {aff} होत आहे, परंतु {neg1} आणि {neg2} {cue} तक्रारीचे अनुपस्थित आहेत."
            sp_cue = add_sp(cue, "negation", assertion_status="not_applicable", temporality="current", safety_critical=True)
            add_sp(neg1, "symptom", assertion_status="negated", negated=True, safety_critical=True, negation_cue_span_id=sp_cue["span_id"])
            add_sp(neg2, "symptom", assertion_status="negated", negated=True, safety_critical=True, negation_cue_span_id=sp_cue["span_id"])
            sp_tl = add_sp(tl, "temporality", assertion_status="not_applicable", temporality="current", safety_critical=False)
            add_sp(aff, "symptom", assertion_status="affirmed", temporality="current", safety_critical=False, temporality_cue_span_id=sp_tl["span_id"])
            add_sp(cond, "condition_mention", assertion_status="affirmed", temporality="current", safety_critical=True)
            cats = ["negated_symptom", "compound_negation"]

        elif category == "allergy_vital":
            allergen, react, (bp, hr, spo2, temp), (med, dose, unit) = combo
            if use_mr_en:
                mr_en_map = {mr_m[0]: en_m for mr_m, en_m in zip(_SLOTS["mr"]["meds"], _SLOTS["mr"]["en_meds"])}
                med, dose, unit = mr_en_map[med]
            tpl_id = f"tpl_mr_{split}_allergy_{'mix' if use_mr_en else 'dev'}"
            if split == "train":
                text = f"{allergen} ची {react} अॅलर्जी नोंदली आहे; BP {bp}, नाडी {hr}, SpO2 {spo2}, तापमान {temp}; {med} {dose}{unit} टाळा."
            elif split == "dev":
                text = f"पूर्वी {allergen} मुळे {react} अॅलर्जी झाली होती; तपासणी {bp}, {hr}, {spo2}, {temp}; {med} {dose}{unit} देऊ नये."
            else:
                text = f"रुग्णास {allergen} अॅलर्जीमुळे {react} होते; नोंदी {bp}, {hr}, {spo2}, {temp}; {med} {dose}{unit} बंद ठेवा."
            add_sp(allergen, "allergy", safety_critical=True)
            add_sp(react, "symptom", safety_critical=True)
            add_sp(bp, "vital", safety_critical=True)
            add_sp(hr, "vital", safety_critical=True)
            add_sp(spo2, "vital", safety_critical=True)
            add_sp(temp, "vital", safety_critical=True)
            add_sp(med, "medication", assertion_status="negated", negated=True, safety_critical=True)
            add_sp(dose, "dosage", assertion_status="negated", negated=True, safety_critical=True)
            add_sp(unit, "unit", assertion_status="negated", negated=True, safety_critical=True)
            cats = ["allergy", "vital", "medication", "dosage", "unit"]

        elif category == "historical_vs_current":
            (pmed, pdose, punit, ptime), (cmed, cdose, cunit), freq, cond = combo
            if use_mr_en:
                mr_en_map = {mr_m[0]: en_m for mr_m, en_m in zip(_SLOTS["mr"]["meds"], _SLOTS["mr"]["en_meds"])}
                cmed, cdose, cunit = mr_en_map[cmed]
            tpl_id = f"tpl_mr_{split}_hist_{'mix' if use_mr_en else 'dev'}"
            if split == "train":
                text = f"पूर्वीची {pmed} {pdose}{punit} {ptime}; सध्या {cond} साठी {cmed} {cdose}{cunit} {freq} चालू आहे."
            elif split == "dev":
                text = f"मागील उपचारात {pmed} {pdose}{punit} {ptime}, तर आता {cond} वर {cmed} {cdose}{cunit} {freq} सुरू आहे."
            else:
                text = f"जुना इतिहास: {pmed} {pdose}{punit} {ptime}; वर्तमान {cond} साठी {cmed} {cdose}{cunit} {freq} घेत आहेत."
            sp_pt = add_sp(ptime, "temporality", assertion_status="not_applicable", temporality="historical", safety_critical=True)
            add_sp(pmed, "medication", temporality="historical", safety_critical=True, temporality_cue_span_id=sp_pt["span_id"])
            add_sp(pdose, "dosage", temporality="historical", safety_critical=True)
            add_sp(punit, "unit", temporality="historical", safety_critical=True)
            add_sp(cmed, "medication", temporality="current", safety_critical=True)
            add_sp(cdose, "dosage", temporality="current", safety_critical=True)
            add_sp(cunit, "unit", temporality="current", safety_critical=True)
            add_sp(freq, "frequency", temporality="current", safety_critical=True)
            add_sp(cond, "condition_mention", temporality="current", safety_critical=True)
            cats = ["historical_med", "current_med", "medication", "dosage", "unit", "frequency"]

        else:
            (fu_text, fu_dur), (miss_text, miss_key), cond, (med, dose, unit) = combo
            if use_mr_en:
                mr_en_map = {mr_m[0]: en_m for mr_m, en_m in zip(_SLOTS["mr"]["meds"], _SLOTS["mr"]["en_meds"])}
                med, dose, unit = mr_en_map[med]
            tpl_id = f"tpl_mr_{split}_followup_{'mix' if use_mr_en else 'dev'}"
            if split == "train":
                text = f"{cond} नियोजन: {med} {dose}{unit} सह {fu_text}; नोंद घ्या की {miss_text}."
            elif split == "dev":
                text = f"{cond} उपचारादरम्यान {med} {dose}{unit} चालू ठेवून {fu_text}, मात्र {miss_text}."
            else:
                text = f"पुढील सल्ला ({cond}): {med} {dose}{unit} सोबत {fu_text}; अपूर्ण माहिती — {miss_text}."
            add_sp(cond, "condition_mention", temporality="current", safety_critical=True)
            add_sp(med, "medication", temporality="current", safety_critical=True)
            add_sp(dose, "dosage", temporality="current", safety_critical=True)
            add_sp(unit, "unit", temporality="current", safety_critical=True)
            add_sp(fu_dur, "duration", temporality="planned", safety_critical=True)
            add_sp("नव्हता" if "नव्हता" in miss_text else ("नव्हती" if "नव्हती" in miss_text else "नाही"), "assertion_status", assertion_status="not_applicable", temporality="unknown", safety_critical=False)
            missing_info.append(miss_key)
            cats = ["follow_up", "missing_information", "duration", "medication"]

    else:  # hi-en (Romanized + Devanagari mixed)
        use_mixed_script = (row_idx % 2 == 1)
        script_variant = "hi-en-mixed" if use_mixed_script else "hi-en-romanized"
        if category == "med_rx":
            (med, dose, unit), freq, dur, cond = combo
            tpl_id = f"tpl_hien_{split}_medrx_{'mix' if use_mixed_script else 'rom'}"
            if use_mixed_script:
                if split == "train":
                    text = f"Active {cond} के लिए {med} {dose}{unit} {freq} for {dur} start karein."
                elif split == "dev":
                    text = f"Ongoing {cond} में {med} {dose} {unit} dose {freq} अगले {dur} lena hai."
                else:
                    text = f"{cond} control करने हेतु {med} {dose}{unit} रोज़ {freq} total {dur} continue karein."
            else:
                if split == "train":
                    text = f"Active {cond} ke liye {med} {dose}{unit} {freq} for {dur} start karni hai."
                elif split == "dev":
                    text = f"Ongoing {cond} mein {med} {dose} {unit} tablet {freq} agle {dur} leni hogi."
                else:
                    text = f"{cond} control karne ke liye {med} {dose}{unit} daily {freq} total {dur} continue rakhein."
            add_sp(cond, "condition_mention", temporality="current", safety_critical=True)
            add_sp(med, "medication", temporality="planned", safety_critical=True)
            add_sp(dose, "dosage", temporality="planned", safety_critical=True)
            add_sp(unit, "unit", temporality="planned", safety_critical=True)
            add_sp(freq, "frequency", temporality="planned", safety_critical=True)
            add_sp(dur, "duration", temporality="planned", safety_critical=True)
            cats = ["medication", "dosage", "unit", "frequency", "duration", "current_med"]

        elif category == "negation_compound":
            (neg1, neg2), aff, tl, cond = combo
            tpl_id = f"tpl_hien_{split}_neg_{'mix' if use_mixed_script else 'rom'}"
            if use_mixed_script:
                cue = "नहीं"
                if split == "train":
                    text = f"Patient ko {neg1} aur {neg2} {cue} hai, sirf {tl} {aff} aur {cond} ki complaint hai."
                elif split == "dev":
                    text = f"Exam mein {neg1} ya {neg2} {cue} mila; {cond} ke saath {tl} {aff} persist karta hai."
                else:
                    text = f"OPD checkup: {neg1} and {neg2} {cue} hain, lekin {tl} {aff} with {cond} present hai."
            else:
                cue = "nahi"
                if split == "train":
                    text = f"Patient ko {neg1} aur {neg2} {cue} hai, sirf {tl} {aff} aur {cond} ki problem hai."
                elif split == "dev":
                    text = f"Triage mein {neg1} ya {neg2} bilkul {cue} tha; {cond} ke saath {tl} {aff} chal raha hai."
                else:
                    text = f"Review note: {neg1} and {neg2} {cue} hain, bas {tl} {aff} with {cond} reported hai."
            sp_cue = add_sp(cue, "negation", assertion_status="not_applicable", temporality="current", safety_critical=True)
            add_sp(neg1, "symptom", assertion_status="negated", negated=True, safety_critical=True, negation_cue_span_id=sp_cue["span_id"])
            add_sp(neg2, "symptom", assertion_status="negated", negated=True, safety_critical=True, negation_cue_span_id=sp_cue["span_id"])
            sp_tl = add_sp(tl, "temporality", assertion_status="not_applicable", temporality="current", safety_critical=False)
            add_sp(aff, "symptom", assertion_status="affirmed", temporality="current", safety_critical=False, temporality_cue_span_id=sp_tl["span_id"])
            add_sp(cond, "condition_mention", assertion_status="affirmed", temporality="current", safety_critical=True)
            cats = ["negated_symptom", "compound_negation"]

        elif category == "allergy_vital":
            allergen, react, (bp, hr, spo2, temp), (med, dose, unit) = combo
            tpl_id = f"tpl_hien_{split}_allergy_{'mix' if use_mixed_script else 'rom'}"
            if use_mixed_script:
                if split == "train":
                    text = f"{allergen} से {react} allergy documented hai; BP {bp}, HR {hr}, SpO2 {spo2}, temp {temp}; {med} {dose}{unit} avoid karein."
                elif split == "dev":
                    text = f"Validation note: {allergen} लेने से {react} allergy हुई थी; जांच BP {bp}, HR {hr}, SpO2 {spo2}, temp {temp}; {med} {dose}{unit} न दें."
                else:
                    text = f"Clinical alert: {allergen} reaction ({react}) recorded; vitals BP {bp}, HR {hr}, SpO2 {spo2}, temp {temp}; {med} {dose}{unit} बंद रखें."
            else:
                if split == "train":
                    text = f"Patient ko {allergen} se {react} allergy noted hai; BP {bp}, HR {hr}, SpO2 {spo2}, temp {temp}; {med} {dose}{unit} avoid karein."
                elif split == "dev":
                    text = f"Pehle {allergen} lene par {react} allergy hui thi; vitals {bp}, {hr}, {spo2}, {temp}; {med} {dose}{unit} mat dein."
                else:
                    text = f"Alert: {allergen} reaction causing {react}; aaj {bp}, pulse {hr}, oxygen {spo2}, {temp} record hua; {med} {dose}{unit} hold rakhein."
            add_sp(allergen, "allergy", safety_critical=True)
            add_sp(react, "symptom", safety_critical=True)
            add_sp(bp, "vital", safety_critical=True)
            add_sp(hr, "vital", safety_critical=True)
            add_sp(spo2, "vital", safety_critical=True)
            add_sp(temp, "vital", safety_critical=True)
            add_sp(med, "medication", assertion_status="negated", negated=True, safety_critical=True)
            add_sp(dose, "dosage", assertion_status="negated", negated=True, safety_critical=True)
            add_sp(unit, "unit", assertion_status="negated", negated=True, safety_critical=True)
            cats = ["allergy", "vital", "medication", "dosage", "unit"]

        elif category == "historical_vs_current":
            (pmed, pdose, punit, ptime), (cmed, cdose, cunit), freq, cond = combo
            tpl_id = f"tpl_hien_{split}_hist_{'mix' if use_mixed_script else 'rom'}"
            if use_mixed_script:
                if split == "train":
                    text = f"Past में {pmed} {pdose}{punit} {ptime}; अभी {cond} के लिए {cmed} {cdose}{cunit} {freq} chal rahi hai."
                elif split == "dev":
                    text = f"Dev history: {pmed} {pdose}{punit} {ptime} बंद हुई; वर्तमान {cond} पर {cmed} {cdose}{cunit} {freq} जारी है."
                else:
                    text = f"Prior record: {pmed} {pdose}{punit} {ptime}; अब {cond} control हेतु {cmed} {cdose}{cunit} {freq} चल रही है."
            else:
                if split == "train":
                    text = f"Past mein {pmed} {pdose}{punit} {ptime}; abhi {cond} ke liye {cmed} {cdose}{cunit} {freq} chal rahi hai."
                elif split == "dev":
                    text = f"Purane chart mein {pmed} {pdose}{punit} {ptime}, jabki current {cond} par {cmed} {cdose}{cunit} {freq} ongoing hai."
                else:
                    text = f"Previous treatment {pmed} {pdose}{punit} {ptime}; aajkal {cond} ke liye {cmed} {cdose}{cunit} {freq} le rahe hain."
            sp_pt = add_sp(ptime, "temporality", assertion_status="not_applicable", temporality="historical", safety_critical=True)
            add_sp(pmed, "medication", temporality="historical", safety_critical=True, temporality_cue_span_id=sp_pt["span_id"])
            add_sp(pdose, "dosage", temporality="historical", safety_critical=True)
            add_sp(punit, "unit", temporality="historical", safety_critical=True)
            add_sp(cmed, "medication", temporality="current", safety_critical=True)
            add_sp(cdose, "dosage", temporality="current", safety_critical=True)
            add_sp(cunit, "unit", temporality="current", safety_critical=True)
            add_sp(freq, "frequency", temporality="current", safety_critical=True)
            add_sp(cond, "condition_mention", temporality="current", safety_critical=True)
            cats = ["historical_med", "current_med", "medication", "dosage", "unit", "frequency"]

        else:
            (fu_text, fu_dur), (miss_text, miss_key), cond, (med, dose, unit) = combo
            tpl_id = f"tpl_hien_{split}_followup_{'mix' if use_mixed_script else 'rom'}"
            if use_mixed_script:
                if split == "train":
                    text = f"{cond} plan: {med} {dose}{unit} के साथ {fu_text}; नोट करें कि {miss_text}."
                elif split == "dev":
                    text = f"{cond} समीक्षा हेतु {med} {dose}{unit} जारी रखकर {fu_text}, लेकिन {miss_text}."
                else:
                    text = f"Follow-up ({cond}): {med} {dose}{unit} संग {fu_text}; चार्ट में {miss_text}."
            else:
                if split == "train":
                    text = f"{cond} follow up plan: {med} {dose}{unit} continue karein aur {fu_text}; note: {miss_text}."
                elif split == "dev":
                    text = f"{cond} advice with {med} {dose}{unit}: {fu_text}, lekin {miss_text}."
                else:
                    text = f"Discharge note ({cond}): {med} {dose}{unit} ke saath {fu_text}; missing detail — {miss_text}."
            add_sp(cond, "condition_mention", temporality="current", safety_critical=True)
            add_sp(med, "medication", temporality="current", safety_critical=True)
            add_sp(dose, "dosage", temporality="current", safety_critical=True)
            add_sp(unit, "unit", temporality="current", safety_critical=True)
            add_sp(fu_dur, "duration", temporality="planned", safety_critical=True)
            add_sp("missing" if "missing" in miss_text else "nahi", "assertion_status", assertion_status="not_applicable", temporality="unknown", safety_critical=False)
            missing_info.append(miss_key)
            cats = ["follow_up", "missing_information", "duration", "medication"]

    return text, spans, cats, script_variant, missing_info, tpl_id


def build_ner_v1_record(row: dict[str, Any]) -> dict[str, Any]:
    """Convert a v2 dataset row into a schema-valid `medscribe.clinical_ner.v1` record.

    Synthetic rows are strictly tagged `validation_provenance="synthetic_template"`
    and `adjudication.status="synthetic_only"`, never `"clinician_validated"`.
    """
    return {
        "schema_version": SCHEMA_VERSION,
        "sample_id": row["sample_id"],
        "dataset_version": row["dataset_version"],
        "split": row["split"],
        "language": row["language"],
        "reference_text": row["reference_text"],
        "source_type": "synthetic",
        "validation_provenance": "synthetic_template",
        "consultation_id": row["consultation_id"],
        "speaker_id": row["speaker_id"],
        "missing_information": list(row.get("missing_information", [])),
        "annotator_submissions": [
            {
                "annotator_id": "dataset_v2_template_generator",
                "annotator_role": "synthetic_generator",
                "annotated_at": "2026-12-03T00:00:00Z",
                "blinded": False,
                "spans": list(row["spans"]),
            }
        ],
        "adjudication": {
            "status": "synthetic_only",
            "adjudicator_id": None,
            "adjudicator_role": "none",
            "adjudicated_at": None,
            "conflict_count": 0,
            "disagreement_notes": "Synthetic template-emitted spans; requires blinded dual human annotation + senior clinician adjudication before clinical validation claims.",
            "adjudicated_spans": [],
        },
        "iaa": {
            "iaa_computed": False,
            "annotator_ids": ["dataset_v2_template_generator"],
            "span_exact_f1": None,
            "span_relaxed_f1": None,
            "entity_type_cohens_kappa": None,
            "assertion_cohens_kappa": None,
            "temporality_cohens_kappa": None,
            "safety_critical_recall": None,
            "iaa_notes": "IAA is not applicable to single synthetic generator outputs.",
        },
    }


def _compute_split_counts(target_size: int, split_ratios: dict[str, float]) -> dict[str, int]:
    """Allocate `target_size` deterministically across 4 languages and `train/dev/test`."""
    if target_size < 12:
        raise ValueError("target_size must be at least 12 to cover all 4 languages x 3 splits.")
    per_lang_base, rem = divmod(target_size, len(ev.SUPPORTED_LANGUAGES))
    if rem != 0:
        raise ValueError(f"target_size ({target_size}) must be divisible by {len(ev.SUPPORTED_LANGUAGES)} languages.")
    train_n = int(round(per_lang_base * split_ratios["train"]))
    dev_n = int(round(per_lang_base * split_ratios["dev"]))
    test_n = per_lang_base - train_n - dev_n
    if min(train_n, dev_n, test_n) <= 0:
        raise ValueError(f"Each split per language must be >= 1; got train={train_n}, dev={dev_n}, test={test_n}")
    return {"train": train_n, "dev": dev_n, "test": test_n}


def _distribute_across_categories(n: int, categories: tuple[str, ...]) -> dict[str, int]:
    base, rem = divmod(n, len(categories))
    return {cat: base + (1 if idx < rem else 0) for idx, cat in enumerate(categories)}


def build_dataset_v2(
    target_size: int = DEFAULT_TARGET_SIZE,
    split_ratios: dict[str, float] | None = None,
    seed: int = DEFAULT_SEED,
) -> dict[str, list[dict[str, Any]]]:
    """Build deterministic `medscribe.multilingual.v2` (`train`, `dev`, `test`) manifests."""
    ratios = split_ratios or DEFAULT_SPLIT_RATIOS
    split_counts = _compute_split_counts(target_size, ratios)
    categories = ("med_rx", "negation_compound", "allergy_vital", "historical_vs_current", "followup_missing")

    output: dict[str, list[dict[str, Any]]] = {"train": [], "dev": [], "test": []}
    global_idx = 0

    for lang_idx, lang in enumerate(ev.SUPPORTED_LANGUAGES):
        lang_tag = lang.replace("-", "")
        for split_idx, split in enumerate(("train", "dev", "test")):
            n_rows = split_counts[split]
            cat_counts = _distribute_across_categories(n_rows, categories)
            voices = VOICE_PROFILES_V2[lang][split]
            noises = NOISE_CONDITIONS[split]

            generated: list[dict[str, Any]] = []
            for cat_idx, cat in enumerate(categories):
                cat_seed = seed + (lang_idx * 10000) + (split_idx * 1000) + (cat_idx * 100)
                generated.extend(_generate_category_rows(lang, split, cat, cat_counts[cat], cat_seed))

            for local_i, item in enumerate(generated):
                global_idx += 1
                voice = voices[local_i % len(voices)]
                noise = noises[(local_i // len(voices)) % len(noises)]
                # Group 3 utterances per consultation inside the split+speaker
                consult_num = (local_i // 3) + 1
                sample_id = f"v2_{split}_{lang_tag}_{local_i + 1:04d}"
                consultation_id = f"v2_cons_{split}_{lang_tag}_{consult_num:04d}"
                ref_text = item["reference_text"]

                med_entities = sorted(
                    {
                        sp["text"].lower()
                        for sp in item["spans"]
                        if sp["entity_type"] in {"medication", "dosage", "unit", "frequency", "duration", "symptom", "condition_mention", "allergy", "vital"}
                    }
                )
                neg_terms = sorted(
                    {sp["text"].lower() for sp in item["spans"] if sp["negated"] is True}
                )

                rec: dict[str, Any] = {
                    "sample_id": sample_id,
                    "dataset_version": DATASET_VERSION,
                    "schema_version": SCHEMA_VERSION,
                    "audio_path": f"audio/v2/{split}/{lang}/{sample_id}.wav",
                    "reference_text": ref_text,
                    "reference_text_sha256": sha256_normalized_text(ref_text),
                    "raw_text_sha256": sha256_raw_text(ref_text),
                    "language": lang,
                    "script_variant": item["script_variant"],
                    "speaker_id": voice["speaker_id"],
                    "consultation_id": consultation_id,
                    "template_id": item["template_id"],
                    "voice_profile_id": voice["voice_profile_id"],
                    "tts_voice_id": voice["tts_voice_id"],
                    "tts_rate": voice["tts_rate"],
                    "tts_pitch": voice["tts_pitch"],
                    "noise_condition": noise["label"],
                    "noise_snr_db": noise["snr_db"],
                    "split": split,
                    "source": "medscribe_synthetic_v2_builder",
                    "license": "Apache-2.0",
                    "consent_or_synthetic": "synthetic",
                    "validation_provenance": "synthetic_template",
                    "sample_rate": TARGET_SAMPLE_RATE,
                    "clinical_categories": item["clinical_categories"],
                    "missing_information": item["missing_information"],
                    "medical_entities": med_entities,
                    "negated_terms": neg_terms,
                    "spans": item["spans"],
                    "tts_seed": seed + global_idx,
                }
                output[split].append(rec)

    return output


@dataclass
class V2IntegrityReport:
    total_count: int = 0
    split_counts: dict[str, int] = field(default_factory=dict)
    language_counts: dict[str, int] = field(default_factory=dict)
    script_variant_counts: dict[str, int] = field(default_factory=dict)
    category_counts: dict[str, int] = field(default_factory=dict)
    cross_split_violations: list[str] = field(default_factory=list)
    frozen_a4_leakage_violations: list[str] = field(default_factory=list)
    duplicate_sample_ids: int = 0
    duplicate_reference_hashes: int = 0
    span_offset_errors: int = 0

    @property
    def is_clean(self) -> bool:
        return (
            self.total_count > 0
            and not self.cross_split_violations
            and not self.frozen_a4_leakage_violations
            and self.duplicate_sample_ids == 0
            and self.duplicate_reference_hashes == 0
            and self.span_offset_errors == 0
        )


def verify_v2_leakage_and_partitions(
    splits: dict[str, list[dict[str, Any]]],
    frozen_a4_records: list[dict[str, Any]] | None = None,
) -> V2IntegrityReport:
    """Verify strict speaker/consultation/template/voice/hash disjointness.

    Cryptographically guarantees ZERO overlap with the frozen A4.2 64-sample
    `test_held_out` set (and A4.1 `dev` set).
    """
    if frozen_a4_records is None:
        a4_dev, a4_eval = a4_ds.build_synthetic_dataset()
        frozen_a4_records = a4_dev + a4_eval

    frozen_norm_hashes = {sha256_normalized_text(r["reference_text"]) for r in frozen_a4_records}
    frozen_raw_hashes = {sha256_raw_text(r["reference_text"]) for r in frozen_a4_records}
    frozen_speakers = {str(r["speaker_id"]) for r in frozen_a4_records}
    frozen_consults = {str(r["consultation_id"]) for r in frozen_a4_records}
    frozen_sample_ids = {str(r["sample_id"]) for r in frozen_a4_records}

    report = V2IntegrityReport()
    seen_ids: set[str] = set()
    seen_hashes: set[str] = set()

    split_sets: dict[str, dict[str, set[str]]] = {}
    for split_name, rows in splits.items():
        report.split_counts[split_name] = len(rows)
        report.total_count += len(rows)
        s_speakers: set[str] = set()
        s_consults: set[str] = set()
        s_templates: set[str] = set()
        s_voices: set[str] = set()
        s_hashes: set[str] = set()

        for rec in rows:
            sid = str(rec["sample_id"])
            if sid in seen_ids:
                report.duplicate_sample_ids += 1
            seen_ids.add(sid)

            norm_h = sha256_normalized_text(rec["reference_text"])
            raw_h = sha256_raw_text(rec["reference_text"])
            if norm_h in seen_hashes:
                report.duplicate_reference_hashes += 1
            seen_hashes.add(norm_h)

            if norm_h in frozen_norm_hashes or raw_h in frozen_raw_hashes:
                report.frozen_a4_leakage_violations.append(f"Text hash overlap with frozen A4 on {sid}")
            if rec["speaker_id"] in frozen_speakers:
                report.frozen_a4_leakage_violations.append(f"Speaker overlap with frozen A4 on {sid}")
            if rec["consultation_id"] in frozen_consults:
                report.frozen_a4_leakage_violations.append(f"Consultation overlap with frozen A4 on {sid}")
            if sid in frozen_sample_ids:
                report.frozen_a4_leakage_violations.append(f"Sample ID overlap with frozen A4 on {sid}")

            for sp in rec.get("spans", []):
                if rec["reference_text"][sp["start_char"] : sp["end_char"]] != sp["text"]:
                    report.span_offset_errors += 1

            lang = rec["language"]
            report.language_counts[lang] = report.language_counts.get(lang, 0) + 1
            sv = rec["script_variant"]
            report.script_variant_counts[sv] = report.script_variant_counts.get(sv, 0) + 1
            for cat in rec.get("clinical_categories", []):
                report.category_counts[cat] = report.category_counts.get(cat, 0) + 1

            s_speakers.add(rec["speaker_id"])
            s_consults.add(rec["consultation_id"])
            s_templates.add(rec["template_id"])
            s_voices.add(rec["voice_profile_id"])
            s_hashes.add(norm_h)

        split_sets[split_name] = {
            "speaker_id": s_speakers,
            "consultation_id": s_consults,
            "template_id": s_templates,
            "voice_profile_id": s_voices,
            "text_hash": s_hashes,
        }

    split_names = list(split_sets.keys())
    for i in range(len(split_names)):
        for j in range(i + 1, len(split_names)):
            a, b = split_names[i], split_names[j]
            for dim in ("speaker_id", "consultation_id", "template_id", "voice_profile_id", "text_hash"):
                overlap = split_sets[a][dim] & split_sets[b][dim]
                if overlap:
                    report.cross_split_violations.append(
                        f"Cross-split {dim} leakage between '{a}' and '{b}': {sorted(overlap)[:5]}"
                    )

    return report


def write_dataset_v2(
    output_dir: str | Path,
    splits: dict[str, list[dict[str, Any]]],
    write_ner_v1_jsonl: bool = True,
) -> dict[str, Path]:
    """Write `train.jsonl`, `dev.jsonl`, `test.jsonl` (and optional NER v1 files)."""
    out = Path(output_dir)
    out.mkdir(parents=True, exist_ok=True)
    written: dict[str, Path] = {}

    for split_name, rows in splits.items():
        manifest_path = out / f"v2_{split_name}_manifest.jsonl"
        with manifest_path.open("w", encoding="utf-8", newline="\n") as fh:
            for row in rows:
                fh.write(json.dumps(row, ensure_ascii=False) + "\n")
        written[f"manifest_{split_name}"] = manifest_path

        if write_ner_v1_jsonl:
            ner_path = out / f"v2_{split_name}_clinical_ner_v1.jsonl"
            with ner_path.open("w", encoding="utf-8", newline="\n") as fh:
                for row in rows:
                    fh.write(json.dumps(build_ner_v1_record(row), ensure_ascii=False) + "\n")
            written[f"ner_{split_name}"] = ner_path

    return written
