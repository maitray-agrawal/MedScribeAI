# MedScribeAI Clinical NER, Assertion, Temporality & IAA Annotation Guidelines (`v1`)

> **Schema Reference:** [medscribe.clinical_ner.v1.schema.json](medscribe.clinical_ner.v1.schema.json) (`schema_version = "medscribe.clinical_ner.v1"`)  
> **Languages Covered:** English (`en`), Hindi (`hi`, Devanagari), Marathi (`mr`, Devanagari & `mr-en` code-mixed), and Hinglish (`hi-en`, Romanized & Devanagari-mixed)

---

## 1. Provenance & Anti-Overclaiming Rule (Non-Negotiable)

> **CRITICAL POLICY:** **Single-reviewer labels, automated pre-labels, or synthetic generator labels MUST NEVER be called or tagged `clinician_validated`.**

Every annotation record MUST carry an accurate `validation_provenance` tag:

| `validation_provenance` | Meaning | Allowed `adjudication.status` |
|---|---|---|
| `synthetic_template` | Deterministic spans emitted by synthetic corpus builders (`dataset_v2.py`, etc.) | `synthetic_only` |
| `single_reviewer_draft` | Annotated by exactly 1 human reviewer (not blinded dual-pass) | `pending_second_pass` |
| `dual_annotator_unadjudicated` | Independently annotated by 2 annotators; Pass C adjudication not yet run | `disagreement_open` / `pending_second_pass` |
| `dual_annotator_adjudicated` | Independently annotated by 2 annotators and reconciled by a lead annotator (non-physician) | `adjudicated` |
| `clinician_validated` | Independently annotated by >= 2 blinded annotators, adjudicated by a **`senior_clinician`**, with **`iaa_computed = true`** | `adjudicated` |

The JSON Schema enforces this invariant structurally: any record claiming `validation_provenance = "clinician_validated"` with fewer than 2 annotator submissions, without `senior_clinician` adjudication, or without computed IAA fails schema validation.

---

## 2. Character Indexing & Tokenization Rules

1. **Unicode Normalization:** Apply `unicodedata.normalize("NFC", reference_text)` before computing character offsets so Devanagari vowel signs (*matras*) and nukta combinations have deterministic indices.
2. **Exact Offsets (`start_char`, `end_char`):**
   - Zero-based Python/Unicode codepoint slice indexing: `reference_text[start_char:end_char] == span["text"]` MUST hold for every span.
   - Exclude trailing sentence punctuation (`.`, `,`, `;`, `:`, `।`, `॥`, `?`, `!`) unless punctuation is intrinsic to a unit/measurement (e.g., `38.9`, `148/92`, `98%`).
3. **Joined Dosage + Unit Strings (e.g., `500mg`, `650mg`, `20mg`):**
   - Annotate the numeric quantity as `dosage` (`"500"`) and the unit substring as `unit` (`"mg"`), even when no whitespace separates them (`"500mg"` -> `dosage`: `[s, s+3]`, `unit`: `[s+3, s+5]`).
   - When spoken in words (`"पांच सौ मिलीग्राम"`, `"five hundred milligrams"`), annotate the full numeric phrase as `dosage` and the unit phrase as `unit`.
4. **Cross-Script & Code-Mixed Spans (`hi-en`, `mr-en`):**
   - Annotate surface spans in the exact script present in `reference_text` (e.g., `"bukhar"`, `"बुखार"`, `"पॅरासिटामॉल"`, `"Paracetamol"`).
   - Provide English canonical normalization in `normalized_value` (e.g., `"fever"`, `"paracetamol"`) when unambiguous.

---

## 3. Entity Type Definitions (`12` Core Types)

| `entity_type` | Definition | Examples (`en` / `hi` / `mr` / `hi-en`) | Default `safety_critical` |
|---|---|---|---|
| `medication` | Active drug name, generic/brand, vaccine, ORS, or supplement | `Paracetamol`, `मेटफॉर्मिन`, `पॅरासिटामॉल`, `Amoxicillin` | `true` |
| `dosage` | Numeric or spelled-out strength/quantity of a medication | `500`, `1000`, `20`, `250`, `5`, `two tablets` | `true` |
| `unit` | Measurement unit of medication dosage or vital/lab | `mg`, `mcg`, `ml`, `मिलीग्राम`, `mmHg`, `bpm`, `%`, `kg`, `C` | `true` (if drug/vital unit) |
| `frequency` | Dosing interval or schedule | `twice daily`, `BD`, `TID`, `दिन में दो बार`, `दर आठ तासांनी`, `raat ko` | `true` |
| `duration` | Treatment or symptom/follow-up time span | `for 7 days`, `five days`, `पांच दिन`, `दहा दिवस`, `3 days` | `true` (for meds) |
| `symptom` | Patient-reported or observed clinical symptom/sign | `fever`, `chest pain`, `बुखार`, `उल्टी`, `दस्त`, `ताप`, `kharash` | `true` (red-flag/negated) / `false` (minor) |
| `condition_mention` | Diagnosed or suspected disease/syndrome | `Type 2 diabetes`, `hypertension`, `मधुमेह`, `मलेरिया`, `CKD`, `asthma` | `true` (chronic/allergen-linked) |
| `allergy` | Allergen substance or allergy reaction/NKDA statement | `penicillin allergy`, `sulfa drug allergy`, `NKDA`, `एलर्जी`, `अॅलर्जी` | `true` |
| `vital` | Vital sign label + reading or standalone physiological measurement | `BP 148/92 mmHg`, `38.9 C`, `SpO2 98%`, `94 bpm`, `वजन 70 kg` | `true` |
| `negation` | Explicit linguistic negation cue | `no`, `denies`, `not`, `without`, `नहीं`, `नाही`, `नाहीत`, `nahi hai` | `true` |
| `temporality` | Explicit time-anchor cue indicating current, past, planned, or family timeline | `since yesterday`, `two years ago`, `कल शाम से`, `पूर्वी`, `post-meal`, `next week` | `false` (`true` if alters current vs past med) |
| `assertion_status` | Explicit uncertainty, hypothetical, or conditional trigger cue | `suspected`, `possible`, `rule out`, `if persistent`, `शंका`, `हो सकता है` | `true` |

### Vital Sign Sub-Span Convention
- Annotate the full vital measurement phrase (e.g., `"148/92 mmHg"`, `"SpO2 98%"`, `"38.9 C"`) as `vital`.
- If an embedded unit (`"mmHg"`, `"%"`, `"bpm"`, `"C"`, `"kg"`) is required for token-level unit normalization audits, annotate it as `unit` without removing the enclosing `vital` span.

---

## 4. Assertion Status, Compound Negation & Safety-Critical Rules

### 4.1 `assertion_status` Values
- `affirmed`: Explicitly present, prescribed, measured, or confirmed.
- `negated`: Explicitly denied, absent, or contraindicated/avoided (`negated = true`).
- `uncertain`: Hedged, suspected, differential/rule-out, or unconfirmed (`"possible"`, `"rule out"`, `"may have"`).
- `conditional`: Contingent on future trigger (`"take if fever exceeds 38.5 C"`, `"SOS"`).
- `not_applicable`: Structural cue spans (`negation`, `temporality`, `assertion_status` cue tokens themselves).

### 4.2 Compound Negation Rule (Fixes A4.3 Under-Annotation)
When a single negation cue scopes over multiple coordinated symptoms, allergies, or medications, **ALL** coordinated targets MUST be marked `assertion_status = "negated"` and `negated = true`, linked via `negation_cue_span_id`:
- `"No cough or vomiting"` -> BOTH `"cough"` and `"vomiting"` are `negated = true`.
- `"उल्टी और दस्त नहीं हैं"` -> BOTH `"उल्टी"` and `"दस्त"` are `negated = true`.
- `"रुग्णाला छातीत दुखत नाही आणि मळमळ देखील नाही"` -> BOTH `"छातीत दुखत"` and `"मळमळ"` are `negated = true`.
- `"She denies chest pain, palpitations, or dizziness today"` -> ALL THREE (`"chest pain"`, `"palpitations"`, `"dizziness"`) are `negated = true`.

### 4.3 `safety_critical` Criteria
Set `safety_critical = true` for:
1. All `medication`, `dosage`, `frequency`, `allergy`, `vital`, and `negation` spans.
2. Any `duration` attached to a prescription or acute red-flag onset.
3. Any `symptom` or `condition_mention` that is negated (a negation flip creates clinical risk), involves red-flag presentations (chest pain, dyspnea, syncope, anaphylaxis, severe bleeding), or governs drug contraindication (e.g., CKD + NSAID).
4. Any `assertion_status` uncertainty cue governing diagnosis or therapy.

---

## 5. Temporality & Experiencer Rules

| `temporality` | When to Use | Example |
|---|---|---|
| `current` | Active problem, current vitals, active ongoing medication | `"Continue Metformin 1000mg"`, `"High fever 39.0 C since yesterday"` |
| `historical` | Resolved past condition or discontinued prior therapy | `"prior malaria two years ago"`, `"childhood asthma"`, `"stopped Ibuprofen last month"` |
| `planned` | Newly ordered, future titration, or scheduled follow-up | `"Start Amoxicillin 500mg"`, `"follow up in 5 days"`, `"review CBC tomorrow"` |
| `family_history` | Condition occurring in a blood relative (`experiencer = "family"`) | `"mother has diabetes"`, `"पिताजी को उच्च रक्तचाप"` |
| `unknown` | Insufficient temporal context in the utterance | Standalone fragment without temporal anchor |

Always set `experiencer = "family"` (never `"patient"`) for family history conditions so downstream clinical summarization never attributes a parent's diabetes or CAD to the patient.

---

## 6. Dual-Annotator Workflow & Adjudication Protocol

```text
  Raw Utterance (NFC normalized)
         │
         ├───────────────────────────┐
         ▼                           ▼
  [Pass A: Annotator 1]       [Pass B: Annotator 2]
  (Blinded, independent)      (Blinded, independent)
         │                           │
         └─────────────┬─────────────┘
                       ▼
           [Automated IAA Calculator]
      (Exact/Relaxed F1 + Cohen's Kappa)
                       │
            ┌──────────┴──────────┐
            ▼                     ▼
     (Zero Conflicts)     (Any Disagreement)
            │                     │
            │                     ▼
            │         [Pass C: Senior Clinician]
            │         (Adjudication + Conflict Notes)
            │                     │
            └──────────┬──────────┘
                       ▼
       [Gold Record: validation_provenance]
    ("clinician_validated" ONLY if Pass A+B+C + IAA)
```

### Step-by-Step Protocol
1. **Blinding:** Annotators A and B MUST work on separate copies without seeing each other's spans or automated pre-labels during evaluation benchmarks.
2. **Minimum Coverage for Dual-Pass:** Every `test_held_out` or clinical validation sample MUST receive at least two independent submissions (`annotator_submissions.length >= 2`).
3. **Adjudication (Pass C):**
   - Any span boundary mismatch, entity type mismatch, `assertion_status` mismatch, `temporality` mismatch, or `safety_critical` disagreement increments `adjudication.conflict_count`.
   - A `senior_clinician` adjudicator resolves every conflict, populates `adjudication.adjudicated_spans`, records concise rationale in `adjudication.disagreement_notes`, and sets `adjudication.status = "adjudicated"`.
4. **IAA Computation:**
   - `span_exact_f1`: Exact `(start_char, end_char, entity_type)` match F1 between Annotator A and Annotator B.
   - `span_relaxed_f1`: Character overlap (`IoU >= 0.5`) + matching `entity_type` F1.
   - `entity_type_cohens_kappa`, `assertion_cohens_kappa`, `temporality_cohens_kappa`: Cohen's kappa over aligned spans.
   - `safety_critical_recall`: Recall of `safety_critical = true` spans across annotators against the adjudicated gold set.
   - **Release Gate for Benchmark Claims:** Do not report a human-annotated benchmark split as clinical gold standard unless `span_exact_f1 >= 0.85`, `assertion_cohens_kappa >= 0.85`, and `safety_critical_recall >= 0.90` (or deviations are explicitly disclosed).
