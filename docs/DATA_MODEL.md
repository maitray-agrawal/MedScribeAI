# Data Model & Persistence Strategy (`docs/DATA_MODEL.md`)

> **Canonical Reference:** [PROJECT_BRAIN.md](../PROJECT_BRAIN.md) | **Change Register:** [CHANGES.md](../CHANGES.md)

---

## PART A — CURRENT DATA MODEL (`VERIFIED IMPLEMENTED`)

### A.1 TypeScript Domain Interfaces ([src/types.ts](../src/types.ts))
- **`PatientInfo`:** `id?`, `name`, `age` (`number | string`), `sex?`, `gender?` *(inconsistent duplicate field used by `fhirConverter.ts`)*, `medicalHistory?`, `currentMedications?`, `knownAllergies?`, `encounterType?`, `clinicLocation?`.
- **`SOAPNote`:**
  - `subjective`: `{ chief_complaint, history_of_present_illness, review_of_systems?, current_medications[], allergies[] }`
  - `objective`: `{ vital_signs, physical_exam, labs_and_imaging }`
  - `assessment`: `{ primary_diagnosis, differential_diagnoses[], clinical_summary }`
  - `plan`: `{ prescriptions: Prescription[], diagnostic_tests_ordered[], patient_education, follow_up }`
  - `billing_suggestions?`: `{ icd_10_codes: ICD10Code[], cpt_codes: CPTCode[] }`
  - `safety_alerts?`: `SafetyAlert[]` (`{ type, severity, message }`)
  - `meta?`: `{ uncertainty_flagged: boolean, time_saved_estimate_minutes: number }`
  - `documentation_confidence?`: `{ overall_score, subjective, objective, assessment, plan }` (each section has `{ score, reasoning, missing_information? }`)
- **`EncounterRecord`:** `{ id, timestamp, patientInfo, transcript, soapNote, status: 'draft' | 'finalized', notesEdited? }`.
  *(Note: `App.tsx` saves every encounter with `status: 'finalized'` and never uses `'draft'` or `notesEdited`.)*
- **`SampleScenario`:** `{ id, title, category, description, patientInfo, transcript }`.

> **Governance Reminder ([rules.md](../rules.md)):** Always obtain explicit team approval before modifying shared interfaces in `src/types.ts` because changes affect both `server.ts` and React components.

### A.2 Current Browser Persistence & Online Migration (`work/*` Branches)
- **`feature/developer-a-a1-online-only` (`LEGACY` baseline):** `medscribe_lite_encounters_v1` in `localStorage`.
- **`work/frontend-clinical-workflow` (`IMPLEMENTED` pending merge):** All `localStorage` patient/encounter persistence removed (`medscribe_lite_encounters_v1` deleted); encounters sync through typed API client (`src/api/client.ts`) matching `contracts/openapi.yaml`.
- **`medscribe_lite_language_v1`:** Stores `'en' | 'es'` UI language preference only (non-PHI preference).

### A.3 Neon PostgreSQL Schema & OpenAPI Contract (`work/backend-clinical-platform`)
- `contracts/openapi.yaml` defines 27 paths across `/api/health`, `/api/medscribe/generate`, and `/api/v1/*` (auth, clinics, patients, encounters, audio upload/transcribe, IE extract, verify, SOAP draft/versions, approve/reject, FHIR export, audit logs).
- `db/migrations/001_initial_schema.sql` implements the multi-tenant DDL below with an append-only SQL trigger blocking updates/deletes on `soap_note_versions` rows where `status = 'approved'`, while live execution awaits a configured `DATABASE_URL`.

### A.4 Clinical NER & Assertion Schema (`work/dataset-and-research`)
- `evaluation/annotations/medscribe.clinical_ner.v1.schema.json` enforces 12 clinical entity types with NFC character offsets and strict provenance gating (`synthetic_template` vs `clinician_validated`).

---

## PART B — PROPOSED TARGET DATABASE (`PROPOSED` — Neon PostgreSQL)

Local SQLite and `localStorage` encounter storage are **rejected** for production persistence under the approved **online-only** direction. **Neon PostgreSQL** is the proposed primary database (ADR-01).

### B.1 Entity-Relationship Diagram (`PROPOSED`)

```mermaid
erDiagram
    ORGANIZATIONS ||--o{ CLINICS : owns
    CLINICS ||--o{ USERS : employs
    CLINICS ||--o{ PATIENTS : registers
    CLINICS ||--o{ ENCOUNTERS : conducts
    PATIENTS ||--o{ ENCOUNTERS : has
    USERS ||--o{ ENCOUNTERS : authors
    ENCOUNTERS ||--o{ AUDIO_ASSETS : attaches
    ENCOUNTERS ||--o{ TRANSCRIPTS : records
    ENCOUNTERS ||--o{ SOAP_NOTE_VERSIONS : versions
    SOAP_NOTE_VERSIONS ||--o{ CLINICAL_EVIDENCE_SPANS : grounds
    SOAP_NOTE_VERSIONS ||--o{ SAFETY_ALERTS : flags
    SOAP_NOTE_VERSIONS ||--o{ BILLING_SUGGESTIONS : suggests
    ENCOUNTERS ||--o{ MODEL_RUNS : logs
    CLINICS ||--o{ AUDIT_LOGS : audits

    SOAP_NOTE_VERSIONS {
        uuid id PK
        uuid encounter_id FK
        int version_number
        string status "draft | approved | superseded"
        jsonb soap_payload
        string content_sha256 "Set on approval"
        uuid approved_by FK
        timestamptz approved_at
        uuid parent_version_id FK
        timestamptz created_at
    }

    CLINICAL_EVIDENCE_SPANS {
        uuid id PK
        uuid soap_version_id FK
        uuid transcript_id FK
        string section "S | O | A | P"
        string claim_path
        text claim_text
        text source_quote
        int start_offset
        int end_offset
        string epistemic_status "present | absent | uncertain"
        string temporality "current | past | planned | unknown"
        string provenance "ai_extracted | clinician_entered"
    }
```

### B.2 Proposed Core Tables Summary (`PROPOSED`)
1. **`organizations` & `clinics`:** Multi-tenant isolation, clinic name, address, prescription header config, active plan/status.
2. **`users`:** `id`, `clinic_id`, `email`, `password_hash` (or external auth `subject_id`), `role` (`super_admin | clinic_admin | doctor | receptionist | patient`), `full_name`, `credentials`, `is_active`.
3. **`patients`:** `id`, `clinic_id`, `mrn`, `full_name`, `dob_or_age`, `sex`, `medical_history`, `current_medications`, `known_allergies`, timestamps.
4. **`encounters`:** `id`, `clinic_id`, `patient_id`, `created_by`, `attending_doctor_id`, `encounter_type`, `status` (`intake | draft | in_review | approved`), `current_version_id`, timestamps.
5. **`audio_assets`:** `id`, `encounter_id`, `storage_key` (object storage, never DB blob), `mime_type`, `size_bytes`, `duration_seconds`, `sha256`, `created_at`.
6. **`transcripts`:** `id`, `encounter_id`, `audio_asset_id?`, `version_number`, `source_type` (`manual | asr`), `language_code`, `raw_text`, `postprocessed_text?`, `created_at`.
7. **`soap_note_versions`:** Append-only versions (`draft`, `approved`, `superseded`), structured `jsonb` SOAP payload, `documentation_confidence`, `content_sha256`, `approved_by`, `approved_at`. **Database constraint/trigger prevents UPDATE on rows where `status = 'approved'`.**
8. **`clinical_evidence_spans`:** Grounds claims to `transcript_id`, `source_quote`, offsets, `epistemic_status`, `temporality`, and `provenance` (`ai_extracted` vs `clinician_entered`).
9. **`safety_alerts`:** Drug interaction, allergy, duplicate Rx, missing info, or faithfulness alerts linked to `soap_version_id`, severity, and acknowledgement status.
10. **`billing_suggestions`:** Editable ICD-10 and CPT rows linked to `soap_version_id`, `is_confirmed_by_doctor`, `confidence`, `rationale`.
11. **`model_runs`:** Model traceability (`stage`, `adapter_name`, `model_id`, `checkpoint_version`, `prompt_version`, `latency_ms`, `status`, `created_at`).
12. **`audit_logs`:** Append-only security & clinical audit trail (`actor_user_id`, `actor_role`, `clinic_id`, `action`, `resource_type`, `resource_id`, `metadata_json`, `ip_hash`, `created_at`).
