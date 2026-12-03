"""Synthetic multilingual clinical ASR dataset builder & validator (Ticket A4.1).

Generates deterministic, speaker-disjoint and consultation-disjoint development
(`dev`) and held-out evaluation (`test_held_out`) manifests for four categories:
  - English (`en`)
  - Hindi (`hi`)
  - Marathi (`mr`)
  - Hindi-English code-switching (`hi-en`)

All patients, consultations, and utterances are 100% fictional and synthetic.
Audio files are synthesized externally (e.g. in Google Colab via
`notebooks/02b_synthetic_asr_dataset.ipynb`) and stored in Google Drive.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

import asr_benchmark_eval as ev

TARGET_SAMPLE_RATE = 16000
BASE_SEED = 20260401

# Verified TTS engine registry (only explicitly verified languages are marked supported)
TTS_ENGINE_REGISTRY: dict[str, dict[str, Any]] = {
    "indic_parler_tts": {
        "model_id": "ai4bharat/indic-parler-tts",
        "license": "Apache-2.0",
        "supported_languages": ["en", "hi", "mr", "hi-en"],
        "hi_en_status": "experimental_code_switched",
        "multi_speaker": True,
        "notes": "Open-weight Apache-2.0 multi-speaker TTS covering English and 20+ Indic languages including Hindi and Marathi.",
    },
    "mms_tts": {
        "model_id": "facebook/mms-tts-{eng,hin,mar}",
        "license": "CC-BY-NC-4.0",
        "supported_languages": ["en", "hi", "mr"],
        "hi_en_status": "unsupported",
        "multi_speaker": False,
        "notes": "Non-commercial VITS monolingual checkpoints (eng, hin, mar); single fixed voice per language; code-switching unsupported.",
    },
    "edge_tts": {
        "model_id": "edge-tts (Microsoft Edge online neural voices)",
        "license": "LGPL-3.0 (wrapper) / Microsoft online service terms",
        "supported_languages": ["en", "hi", "mr", "hi-en"],
        "hi_en_status": "cloud_neural_mixed",
        "multi_speaker": True,
        "notes": "Requires outbound internet to Microsoft Read Aloud service; remote voice weights are not version-pinned.",
    },
}

# Speaker voice profiles strictly partitioned between `dev` and `test_held_out`.
# Zero speaker_id overlap is permitted across splits.
SPEAKER_PROFILES: dict[str, dict[str, list[dict[str, str]]]] = {
    "en": {
        "dev": [
            {"speaker_id": "spk_dev_en_1", "edge_voice": "en-IN-NeerjaNeural", "edge_rate": "+0%", "edge_pitch": "+0Hz", "voice_desc": "A clear female speaker speaking English at a steady clinical pace with minimal background noise."},
            {"speaker_id": "spk_dev_en_2", "edge_voice": "en-IN-PrabhatNeural", "edge_rate": "+0%", "edge_pitch": "+0Hz", "voice_desc": "A clear male speaker speaking Indian English calmly and articulately."},
        ],
        "test_held_out": [
            {"speaker_id": "spk_eval_en_1", "edge_voice": "en-IN-NeerjaExpressiveNeural", "edge_rate": "+0%", "edge_pitch": "+0Hz", "voice_desc": "A warm female speaker with neutral Indian English pronunciation at a moderate pace."},
            {"speaker_id": "spk_eval_en_2", "edge_voice": "en-GB-RyanNeural", "edge_rate": "+0%", "edge_pitch": "+0Hz", "voice_desc": "An articulate male speaker delivering clinical statements clearly and steadily."},
            {"speaker_id": "spk_eval_en_3", "edge_voice": "en-US-AriaNeural", "edge_rate": "-5%", "edge_pitch": "+0Hz", "voice_desc": "A soft-spoken female clinician voice speaking slowly and distinctly."},
            {"speaker_id": "spk_eval_en_4", "edge_voice": "en-US-GuyNeural", "edge_rate": "+5%", "edge_pitch": "+0Hz", "voice_desc": "A middle-aged male speaker speaking English briskly in a quiet room."},
        ],
    },
    "hi": {
        "dev": [
            {"speaker_id": "spk_dev_hi_1", "edge_voice": "hi-IN-SwaraNeural", "edge_rate": "+0%", "edge_pitch": "+0Hz", "voice_desc": "A clear female speaker speaking Hindi fluently at a moderate pace."},
            {"speaker_id": "spk_dev_hi_2", "edge_voice": "hi-IN-MadhurNeural", "edge_rate": "+0%", "edge_pitch": "+0Hz", "voice_desc": "A clear male speaker speaking Hindi distinctly in a quiet clinic setting."},
        ],
        "test_held_out": [
            {"speaker_id": "spk_eval_hi_1", "edge_voice": "hi-IN-SwaraNeural", "edge_rate": "-5%", "edge_pitch": "+2Hz", "voice_desc": "A warm female voice speaking standard Hindi clearly at a steady pace."},
            {"speaker_id": "spk_eval_hi_2", "edge_voice": "hi-IN-MadhurNeural", "edge_rate": "-5%", "edge_pitch": "-2Hz", "voice_desc": "A calm male speaker delivering Hindi sentences clearly without background noise."},
            {"speaker_id": "spk_eval_hi_3", "edge_voice": "hi-IN-SwaraNeural", "edge_rate": "+5%", "edge_pitch": "-2Hz", "voice_desc": "An expressive female speaker speaking Hindi slightly briskly and clearly."},
            {"speaker_id": "spk_eval_hi_4", "edge_voice": "hi-IN-MadhurNeural", "edge_rate": "+5%", "edge_pitch": "+2Hz", "voice_desc": "A deep male voice speaking Hindi slowly and clearly."},
        ],
    },
    "mr": {
        "dev": [
            {"speaker_id": "spk_dev_mr_1", "edge_voice": "mr-IN-AarohiNeural", "edge_rate": "+0%", "edge_pitch": "+0Hz", "voice_desc": "A clear female speaker speaking Marathi fluently at a steady pace."},
            {"speaker_id": "spk_dev_mr_2", "edge_voice": "mr-IN-ManoharNeural", "edge_rate": "+0%", "edge_pitch": "+0Hz", "voice_desc": "A clear male speaker speaking Marathi articulately in a quiet room."},
        ],
        "test_held_out": [
            {"speaker_id": "spk_eval_mr_1", "edge_voice": "mr-IN-AarohiNeural", "edge_rate": "-5%", "edge_pitch": "+2Hz", "voice_desc": "A warm female speaker delivering Marathi sentences clearly at a moderate pace."},
            {"speaker_id": "spk_eval_mr_2", "edge_voice": "mr-IN-ManoharNeural", "edge_rate": "-5%", "edge_pitch": "-2Hz", "voice_desc": "A calm male speaker speaking Marathi fluently and distinctly."},
            {"speaker_id": "spk_eval_mr_3", "edge_voice": "mr-IN-AarohiNeural", "edge_rate": "+5%", "edge_pitch": "-2Hz", "voice_desc": "A soft female voice speaking Marathi slowly and clearly."},
            {"speaker_id": "spk_eval_mr_4", "edge_voice": "mr-IN-ManoharNeural", "edge_rate": "+5%", "edge_pitch": "+2Hz", "voice_desc": "An older male voice speaking Marathi at a steady pace."},
        ],
    },
    "hi-en": {
        "dev": [
            {"speaker_id": "spk_dev_hien_1", "edge_voice": "hi-IN-SwaraNeural", "edge_rate": "+0%", "edge_pitch": "+0Hz", "voice_desc": "A clear bilingual female speaker switching naturally between Hindi and English at a moderate pace."},
            {"speaker_id": "spk_dev_hien_2", "edge_voice": "hi-IN-MadhurNeural", "edge_rate": "+0%", "edge_pitch": "+0Hz", "voice_desc": "A clear bilingual male speaker speaking conversational Hindi-English code-switched text."},
        ],
        "test_held_out": [
            {"speaker_id": "spk_eval_hien_1", "edge_voice": "hi-IN-SwaraNeural", "edge_rate": "-5%", "edge_pitch": "+2Hz", "voice_desc": "A natural bilingual female voice speaking mixed Hindi and English medical terms clearly."},
            {"speaker_id": "spk_eval_hien_2", "edge_voice": "hi-IN-MadhurNeural", "edge_rate": "-5%", "edge_pitch": "-2Hz", "voice_desc": "An articulate bilingual male voice speaking Hindi-English sentences steadily."},
            {"speaker_id": "spk_eval_hien_3", "edge_voice": "en-IN-NeerjaNeural", "edge_rate": "-5%", "edge_pitch": "+0Hz", "voice_desc": "A calm female bilingual speaker speaking slowly with clear English medication names."},
            {"speaker_id": "spk_eval_hien_4", "edge_voice": "en-IN-PrabhatNeural", "edge_rate": "+5%", "edge_pitch": "+0Hz", "voice_desc": "A brisk male bilingual speaker delivering mixed Hindi and English consultation dialogue."},
        ],
    },
}


# 24 utterances per language (8 dev + 16 test_held_out) = 96 total fictional utterances.
# Each entry is assigned deterministically to a split-local speaker & consultation.
_RAW_CORPUS: dict[str, list[dict[str, Any]]] = {
    "en": [
        # --- DEV (8) ---
        {"split": "dev", "text": "Patient reports no fever today and is eating normally.", "entities": ["fever"], "negated": ["fever"]},
        {"split": "dev", "text": "Patient has high fever of 39.0 C with chills since yesterday.", "entities": ["fever", "39.0 c"], "negated": []},
        {"split": "dev", "text": "Patient denies chest pain or shortness of breath.", "entities": ["chest pain"], "negated": ["chest pain"]},
        {"split": "dev", "text": "Patient complains of sharp chest pain on exertion.", "entities": ["chest pain"], "negated": []},
        {"split": "dev", "text": "Take Paracetamol 500mg twice daily for five days.", "entities": ["paracetamol", "500mg", "twice daily"], "negated": []},
        {"split": "dev", "text": "History of Type 2 diabetes managed with Metformin 500mg once daily.", "entities": ["diabetes", "metformin", "500mg", "once daily"], "negated": []},
        {"split": "dev", "text": "Documented penicillin allergy causing hives; avoid Amoxicillin.", "entities": ["penicillin", "allergy", "amoxicillin"], "negated": []},
        {"split": "dev", "text": "Family history positive for hypertension in both parents.", "entities": ["hypertension"], "negated": []},
        # --- TEST HELD OUT (16) ---
        {"split": "test_held_out", "text": "No fever recorded at triage; temperature is 36.8 C.", "entities": ["fever", "36.8 c"], "negated": ["fever"]},
        {"split": "test_held_out", "text": "Persistent fever of 38.9 C with body aches for three days.", "entities": ["fever", "38.9 c"], "negated": []},
        {"split": "test_held_out", "text": "She denies chest pain, palpitations, or dizziness today.", "entities": ["chest pain"], "negated": ["chest pain"]},
        {"split": "test_held_out", "text": "Central chest pain radiating to the left arm for one hour.", "entities": ["chest pain"], "negated": []},
        {"split": "test_held_out", "text": "Prescribe Paracetamol 650mg three times daily for three days.", "entities": ["paracetamol", "650mg"], "negated": []},
        {"split": "test_held_out", "text": "Continue Metformin 1000mg twice daily after breakfast and dinner.", "entities": ["metformin", "1000mg", "twice daily"], "negated": []},
        {"split": "test_held_out", "text": "Increase Amlodipine from 5mg to 10mg once daily at bedtime.", "entities": ["amlodipine", "5mg", "10mg", "once daily"], "negated": []},
        {"split": "test_held_out", "text": "Start Amoxicillin 500mg every 8 hours for 7 days.", "entities": ["amoxicillin", "500mg", "every 8 hours", "for 7 days"], "negated": []},
        {"split": "test_held_out", "text": "Severe sulfa drug allergy noted; no known allergy to Ibuprofen.", "entities": ["allergy", "ibuprofen"], "negated": ["allergy"]},
        {"split": "test_held_out", "text": "Blood pressure is 148/92 mmHg, heart rate 94 bpm, SpO2 98%.", "entities": ["148/92 mmhg", "94 bpm", "98%"], "negated": []},
        {"split": "test_held_out", "text": "No cough or vomiting; mild watery diarrhea since morning.", "entities": ["cough", "vomiting", "diarrhea"], "negated": ["cough"]},
        {"split": "test_held_out", "text": "Medical history includes childhood asthma and prior malaria two years ago.", "entities": ["malaria"], "negated": []},
        {"split": "test_held_out", "text": "Father had coronary artery disease and mother has diabetes.", "entities": ["diabetes"], "negated": []},
        {"split": "test_held_out", "text": "Weight 68 kg, respiratory rate 18, no pedal edema observed.", "entities": ["68 kg"], "negated": ["pedal"]},
        {"split": "test_held_out", "text": "Avoid Diclofenac 50mg due to chronic kidney disease.", "entities": ["diclofenac", "50mg"], "negated": []},
        {"split": "test_held_out", "text": "Take Zinc Sulfate 20mg once daily for 10 days with oral rehydration salts.", "entities": ["zinc", "20mg", "once daily", "for 10 days"], "negated": []},
    ],
    "hi": [
        # --- DEV (8) ---
        {"split": "dev", "text": "मरीज को आज बुखार नहीं है और भूख सामान्य है।", "entities": [], "negated": ["बुखार"]},
        {"split": "dev", "text": "मरीज को कल शाम से तेज बुखार और ठंड लग रही है।", "entities": [], "negated": []},
        {"split": "dev", "text": "सीने में दर्द नहीं है, केवल हल्की खांसी है।", "entities": [], "negated": ["दर्द"]},
        {"split": "dev", "text": "चलने पर सीने में भारी दर्द और सांस फूलने की शिकायत है।", "entities": [], "negated": []},
        {"split": "dev", "text": "पेरासिटामोल 500mg दिन में दो बार पांच दिन के लिए दें।", "entities": ["500mg"], "negated": []},
        {"split": "dev", "text": "पिछले पांच साल से मधुमेह की बीमारी है और मेटफॉर्मिन ले रहे हैं।", "entities": [], "negated": []},
        {"split": "dev", "text": "पेनिसिलिन से त्वचा पर दाने की एलर्जी पहले हो चुकी है।", "entities": [], "negated": []},
        {"split": "dev", "text": "परिवार में पिताजी को उच्च रक्तचाप की समस्या रही है।", "entities": [], "negated": []},
        # --- TEST HELD OUT (16) ---
        {"split": "test_held_out", "text": "जांच के समय बुखार नहीं है और तापमान 37.0 डिग्री है।", "entities": [], "negated": ["बुखार"]},
        {"split": "test_held_out", "text": "तीन दिन से लगातार बुखार 38.8 C और सिर में दर्द है।", "entities": ["38.8 c"], "negated": []},
        {"split": "test_held_out", "text": "मरीज को सीने में दर्द नहीं है और चक्कर भी नहीं आ रहे।", "entities": [], "negated": ["दर्द"]},
        {"split": "test_held_out", "text": "सुबह से सीने में तेज दर्द और पसीना आने की समस्या है।", "entities": [], "negated": []},
        {"split": "test_held_out", "text": "पेरासिटामोल 650mg दिन में तीन बार तीन दिन तक लें।", "entities": ["650mg"], "negated": []},
        {"split": "test_held_out", "text": "मेटफॉर्मिन 1000mg सुबह और रात भोजन के बाद जारी रखें।", "entities": ["1000mg"], "negated": []},
        {"split": "test_held_out", "text": "एम्लोडिपिन 5mg को बढ़ाकर 10mg रात में एक बार कर दें।", "entities": ["5mg", "10mg"], "negated": []},
        {"split": "test_held_out", "text": "एमोक्सिसिलिन 250mg हर आठ घंटे में सात दिन तक दें।", "entities": ["250mg"], "negated": []},
        {"split": "test_held_out", "text": "मरीज को किसी भी दवा से एलर्जी नहीं है।", "entities": [], "negated": ["एलर्जी"]},
        {"split": "test_held_out", "text": "पेनिसिलिन और सल्फा दवाओं से गंभीर एलर्जी दर्ज है।", "entities": [], "negated": []},
        {"split": "test_held_out", "text": "रक्तचाप 154/94 mmHg और हृदय गति 92 bpm मापी गई।", "entities": ["154/94 mmhg", "92 bpm"], "negated": []},
        {"split": "test_held_out", "text": "उल्टी और दस्त नहीं हैं, केवल जोड़ों में हल्का दर्द है।", "entities": [], "negated": ["दस्त"]},
        {"split": "test_held_out", "text": "पुराने मेडिकल इतिहास में दो साल पहले मलेरिया और अस्थमा दर्ज है।", "entities": [], "negated": []},
        {"split": "test_held_out", "text": "माताजी को टाइप 2 डायबिटीज और हृदय रोग का पारिवारिक इतिहास है।", "entities": [], "negated": []},
        {"split": "test_held_out", "text": "ऑक्सीजन स्तर 98% और वजन 64 kg दर्ज किया गया।", "entities": ["98%", "64 kg"], "negated": []},
        {"split": "test_held_out", "text": "जिंक सल्फेट 20mg रोज एक बार दस दिन तक ओआरएस के साथ पिएं।", "entities": ["20mg"], "negated": []},
    ],
    "mr": [
        # --- DEV (8) ---
        {"split": "dev", "text": "रुग्णाला आज ताप नाही आहे आणि भूक चांगली आहे.", "entities": [], "negated": ["ताप"]},
        {"split": "dev", "text": "रुग्णाला दोन दिवसांपासून जोरदार ताप आणि थंडी वाजत आहे.", "entities": [], "negated": []},
        {"split": "dev", "text": "छातीत दुखत नाही आहे, फक्त थोडा खोकला आहे.", "entities": [], "negated": ["दुखत"]},
        {"split": "dev", "text": "चालताना छातीत खूप दुखत आहे आणि दम लागत आहे.", "entities": [], "negated": []},
        {"split": "dev", "text": "पॅरासिटामॉल 500mg दिवसातून दोनदा पाच दिवस घ्या.", "entities": ["500mg"], "negated": []},
        {"split": "dev", "text": "मागील सहा वर्षांपासून मधुमेहाचा त्रास आणि मेटफॉर्मिन चालू आहे.", "entities": [], "negated": []},
        {"split": "dev", "text": "पेनिसिलिन औषधाची अॅलर्जी असून अंगावर पुरळ येतात.", "entities": [], "negated": []},
        {"split": "dev", "text": "कुटुंबात वडिलांना उच्च रक्तदाबाचा आजार होता.", "entities": [], "negated": []},
        # --- TEST HELD OUT (16) ---
        {"split": "test_held_out", "text": "तपासणीदरम्यान ताप नाही आणि तापमान 36.9 C आहे.", "entities": ["36.9 c"], "negated": ["ताप"]},
        {"split": "test_held_out", "text": "तीन दिवसांपासून ताप 39.1 C आणि डोकेदुखी होत आहे.", "entities": ["39.1 c"], "negated": []},
        {"split": "test_held_out", "text": "रुग्णाला छातीत दुखत नाही आणि मळमळ देखील नाही.", "entities": [], "negated": ["दुखत"]},
        {"split": "test_held_out", "text": "सकाळपासून छातीत तीव्र दुखणे आणि घाम येत आहे.", "entities": [], "negated": []},
        {"split": "test_held_out", "text": "पॅरासिटामॉल 650mg दिवसातून तीनदा तीन दिवसांसाठी द्या.", "entities": ["650mg"], "negated": []},
        {"split": "test_held_out", "text": "मेटफॉर्मिन 1000mg जेवणानंतर सकाळ संध्याकाळ चालू ठेवा.", "entities": ["1000mg"], "negated": []},
        {"split": "test_held_out", "text": "अॅम्लोडिपिन 5mg ऐवजी 10mg रात्री एकदा घ्यावे.", "entities": ["5mg", "10mg"], "negated": []},
        {"split": "test_held_out", "text": "अॅमोक्सिसिलिन 500mg दर आठ तासांनी सात दिवस द्या.", "entities": ["500mg"], "negated": []},
        {"split": "test_held_out", "text": "कोणत्याही औषधाची अॅलर्जी नाही अशी नोंद आहे.", "entities": [], "negated": ["अॅलर्जी"]},
        {"split": "test_held_out", "text": "सल्फा गोळ्यांची गंभीर अॅलर्जी पूर्वी आढळली आहे.", "entities": [], "negated": []},
        {"split": "test_held_out", "text": "रक्तदाब 150/90 mmHg आणि नाडी 88 bpm नोंदवली आहे.", "entities": ["150/90 mmhg", "88 bpm"], "negated": []},
        {"split": "test_held_out", "text": "उलट्या नाही आणि जुलाब देखील होत नाहीत.", "entities": [], "negated": ["उलट्या"]},
        {"split": "test_held_out", "text": "पूर्वीच्या वैद्यकीय इतिहासात मलेरिया आणि दमा नोंदवला आहे.", "entities": [], "negated": []},
        {"split": "test_held_out", "text": "आईला मधुमेह आणि उच्च रक्तदाबाचा कौटुंबिक इतिहास आहे.", "entities": [], "negated": []},
        {"split": "test_held_out", "text": "ऑक्सिजन पातळी 99% आणि वजन 70 kg तपासले.", "entities": ["99%", "70 kg"], "negated": []},
        {"split": "test_held_out", "text": "झिंक 20mg रोज एकदा दहा दिवस ओआरएस सोबत घ्या.", "entities": ["20mg"], "negated": []},
    ],
    "hi-en": [
        # --- DEV (8) ---
        {"split": "dev", "text": "Doctor, aaj bukhar nahi hai aur appetite normal hai.", "entities": ["bukhar"], "negated": ["bukhar"]},
        {"split": "dev", "text": "Kal raat se high fever 38.7 C aur chills aa rahe hain.", "entities": ["fever", "38.7 c"], "negated": []},
        {"split": "dev", "text": "Patient ko chest pain nahi hai, sirf mild cough hai.", "entities": ["chest pain", "cough"], "negated": ["chest pain"]},
        {"split": "dev", "text": "Walking karte waqt chest pain aur breathlessness feel hoti hai.", "entities": ["chest pain"], "negated": []},
        {"split": "dev", "text": "Paracetamol 500mg twice daily five days ke liye likh dijiye.", "entities": ["paracetamol", "500mg", "twice daily"], "negated": []},
        {"split": "dev", "text": "Past medical history mein Type 2 diabetes aur Metformin 500mg chal rahi hai.", "entities": ["diabetes", "metformin", "500mg"], "negated": []},
        {"split": "dev", "text": "Patient ko penicillin allergy hai jisse rash ho jata hai.", "entities": ["penicillin", "allergy", "rash"], "negated": []},
        {"split": "dev", "text": "Family history mein father ko hypertension aur heart disease tha.", "entities": ["hypertension"], "negated": []},
        # --- TEST HELD OUT (16) ---
        {"split": "test_held_out", "text": "Clinic checkup mein fever nahi hai, temperature 36.7 C normal hai.", "entities": ["fever", "36.7 c"], "negated": ["fever"]},
        {"split": "test_held_out", "text": "Teen din se high fever 39.2 C aur severe headache ho raha hai.", "entities": ["fever", "39.2 c", "headache"], "negated": []},
        {"split": "test_held_out", "text": "Chest pain bilkul nahi hai, bas gale mein kharash hai.", "entities": ["chest pain"], "negated": ["chest pain"]},
        {"split": "test_held_out", "text": "Subah se left side chest pain aur sweating ho rahi hai.", "entities": ["chest pain"], "negated": []},
        {"split": "test_held_out", "text": "Paracetamol 650mg three times a day for 3 days start karni hai.", "entities": ["paracetamol", "650mg", "three times a day", "for 3 days"], "negated": []},
        {"split": "test_held_out", "text": "Metformin 1000mg BD meals ke baad daily continue karni hai.", "entities": ["metformin", "1000mg", "bd"], "negated": []},
        {"split": "test_held_out", "text": "Amlodipine 5mg se badha kar 10mg once daily raat ko lena hai.", "entities": ["amlodipine", "5mg", "10mg", "once daily"], "negated": []},
        {"split": "test_held_out", "text": "Amoxicillin 500mg TID for 7 days infection ke liye denge.", "entities": ["amoxicillin", "500mg", "tid", "for 7 days"], "negated": []},
        {"split": "test_held_out", "text": "Kisi bhi medication se allergy nahi hai, NKDA noted.", "entities": ["allergy", "nkda"], "negated": ["allergy"]},
        {"split": "test_held_out", "text": "Patient ko sulfa drug allergy hai isliye alternative antibiotic denge.", "entities": ["allergy"], "negated": []},
        {"split": "test_held_out", "text": "Aaj BP 156/94 mmHg, HR 96 bpm aur SpO2 98% record hua hai.", "entities": ["156/94 mmhg", "96 bpm", "98%"], "negated": []},
        {"split": "test_held_out", "text": "Vomiting nahi hai lekin watery diarrhea subah se chaar baar hua.", "entities": ["vomiting", "diarrhea"], "negated": ["vomiting"]},
        {"split": "test_held_out", "text": "Medical history mein asthma aur do saal pehle malaria hua tha.", "entities": ["malaria"], "negated": []},
        {"split": "test_held_out", "text": "Mother ko diabetes aur hypertension dono ki family history hai.", "entities": ["diabetes", "hypertension"], "negated": []},
        {"split": "test_held_out", "text": "Weight 72 kg hai aur pedal edema bilkul nahi hai.", "entities": ["72 kg"], "negated": ["edema"]},
        {"split": "test_held_out", "text": "Ibuprofen 400mg avoid karein aur Zinc 20mg once daily for 10 days lein.", "entities": ["ibuprofen", "400mg", "zinc", "20mg", "once daily", "for 10 days"], "negated": []},
    ],
}


def build_synthetic_dataset(
    tts_engine_key: str = "indic_parler_tts",
    base_seed: int = BASE_SEED,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Build deterministic `(dev_records, eval_records)` manifests.

    Splits strictly by speaker and consultation:
      - `dev`: 2 speakers x 2 consultations x 2 utterances = 8 per language (32 total)
      - `test_held_out`: 4 speakers x 2 consultations x 2 utterances = 16 per language (64 total)
    """
    if tts_engine_key not in TTS_ENGINE_REGISTRY:
        raise ValueError(f"Unknown tts_engine_key: {tts_engine_key}")

    engine_meta = TTS_ENGINE_REGISTRY[tts_engine_key]
    dev_records: list[dict[str, Any]] = []
    eval_records: list[dict[str, Any]] = []

    global_index = 0
    for lang in ev.SUPPORTED_LANGUAGES:
        lang_tag = lang.replace("-", "")
        entries = _RAW_CORPUS[lang]
        split_buckets = {
            "dev": [e for e in entries if e["split"] == "dev"],
            "test_held_out": [e for e in entries if e["split"] == "test_held_out"],
        }

        for split_name, rows in split_buckets.items():
            speakers = SPEAKER_PROFILES[lang][split_name]
            split_code = "dev" if split_name == "dev" else "eval"
            for idx, item in enumerate(rows):
                global_index += 1
                # 2 consultations per speaker, 2 utterances per consultation
                speaker_idx = (idx // 4) % len(speakers)
                consult_local = (idx // 2) + 1
                speaker_profile = speakers[speaker_idx]

                sample_id = f"syn_{split_code}_{lang_tag}_{idx + 1:03d}"
                consultation_id = f"cons_{split_code}_{lang_tag}_{consult_local:02d}"
                audio_rel_path = f"audio/{split_code}/{lang}/{sample_id}.wav"
                tts_supported = lang in engine_meta["supported_languages"]

                rec: dict[str, Any] = {
                    "sample_id": sample_id,
                    "audio_path": audio_rel_path,
                    "reference_text": item["text"],
                    "language": lang,
                    "speaker_id": speaker_profile["speaker_id"],
                    "consultation_id": consultation_id,
                    "split": split_name,
                    "source": f"synthetic_corpus_{tts_engine_key}",
                    "license": engine_meta["license"],
                    "consent_or_synthetic": "synthetic",
                    "sample_rate": TARGET_SAMPLE_RATE,
                    "audio_duration_seconds": None,  # Populated during TTS synthesis in Colab
                    "tts_engine": tts_engine_key,
                    "tts_model_id": engine_meta["model_id"],
                    "tts_supported": tts_supported,
                    "tts_voice_prompt": speaker_profile["voice_desc"],
                    "tts_voice_id": speaker_profile["edge_voice"],
                    "tts_edge_rate": speaker_profile["edge_rate"],
                    "tts_edge_pitch": speaker_profile["edge_pitch"],
                    "tts_seed": base_seed + global_index,
                    "medical_entities": list(item["entities"]),
                    "negated_terms": list(item["negated"]),
                }

                if split_name == "dev":
                    dev_records.append(rec)
                else:
                    eval_records.append(rec)

    return dev_records, eval_records


def verify_split_integrity(
    dev_records: list[dict[str, Any]],
    eval_records: list[dict[str, Any]],
) -> dict[str, Any]:
    """Verify zero speaker/consultation/transcript leakage and exact counts."""
    val = ev.validate_held_out_manifest(eval_records, dev_records=dev_records)
    dev_langs: dict[str, int] = {}
    for r in dev_records:
        lang = str(r["language"])
        dev_langs[lang] = dev_langs.get(lang, 0) + 1

    all_refs = [ev.normalize_text(r["reference_text"]) for r in (dev_records + eval_records)]
    duplicate_refs = len(all_refs) - len(set(all_refs))

    return {
        "dev_count": len(dev_records),
        "dev_language_counts": dev_langs,
        "eval_eligible_count": len(val.eligible_records),
        "eval_language_counts": val.language_counts,
        "eval_excluded_count": len(val.excluded_records),
        "leakage_violations": val.leakage_violations,
        "duplicate_reference_texts": duplicate_refs,
        "is_clean": (
            val.is_valid_for_benchmark
            and len(val.excluded_records) == 0
            and duplicate_refs == 0
        ),
    }


def write_manifests(output_dir: str | Path, dev_records: list[dict[str, Any]], eval_records: list[dict[str, Any]]) -> tuple[Path, Path]:
    out = Path(output_dir)
    out.mkdir(parents=True, exist_ok=True)
    dev_path = out / "dev_manifest.jsonl"
    eval_path = out / "held_out_manifest.jsonl"

    for p, rows in ((dev_path, dev_records), (eval_path, eval_records)):
        with p.open("w", encoding="utf-8", newline="\n") as fh:
            for row in rows:
                fh.write(json.dumps(row, ensure_ascii=False) + "\n")

    return dev_path, eval_path


def sha256_file(path: str | Path) -> str:
    h = hashlib.sha256()
    with Path(path).open("rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()
