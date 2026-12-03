# Product Requirements Document — MedScribeAI (`docs/PRD.md`)

> **Canonical Reference:** See [PROJECT_BRAIN.md](../PROJECT_BRAIN.md) and [CHANGES.md](../CHANGES.md).
> **Historical Precedent:** The root [prd.md](../prd.md) reflects the earlier hackathon/offline-capable phase and is preserved for historical context only. This document defines both the **CURRENT** verified product and the **PROPOSED** online-only target product.

---

## 1. Problem Statement

Primary care clinics and low-resource healthcare facilities face substantial administrative documentation workloads. During outpatient visits, clinicians must capture patient demographics and history, conduct consultations, write structured SOAP notes, verify drug interactions and allergies, identify missing clinical details, and prepare billing/referral records.

MedScribeAI aims to reduce administrative documentation effort while preserving full clinician responsibility. **It is a clinical documentation assistant, NOT an autonomous diagnostic or prescribing system.**

> **Measurement Note:** Quantitative claims found in legacy docs or UI marketing copy (e.g., "40%+ consultation time lost", "saves 12+ min per encounter", "15 minutes down to under 2 minutes") are **unverified target assumptions (`MOCKED / DEMONSTRATION ONLY`)** and must not be cited as measured performance until formal timing studies are completed.

---

## 2. Target Users & Role Hierarchy

### 2.1 Current Implementation (`VERIFIED IMPLEMENTED`)
There is **no authentication and no RBAC** in the current repository. Any user who opens the application can access both `LandingPage` and the clinical workstation (`PatientForm`, `TranscriptInput`, `SOAPNoteView`, `PrintPrescriptionModal`, `FHIRExportModal`, `EncounterHistoryModal`, `ClinicAnalyticsModal`).

### 2.2 Proposed Role Hierarchy (`PROPOSED` — None Implemented Today)

| Role | Purpose | Permitted Actions (`PROPOSED`) | Restricted Actions (`PROPOSED`) | Data Visibility (`PROPOSED`) | Approval & Admin Boundaries |
|---|---|---|---|---|---|
| **Super Admin** | Platform-level organization & tenant management | Provision clinics/organizations, manage platform policies, inspect system health & anonymized model metrics | Cannot sign clinical notes or alter medical plans; routine raw PHI access restricted (`UNKNOWN` — break-glass policy pending ADR) | Platform metadata, clinic rosters, aggregate audit/telemetry | Owns platform governance, NOT clinical care |
| **Clinic Admin** | Clinic configuration, staff & operational management | Manage clinic profile (name, address, Rx header), invite/deactivate clinic staff, assign roles, view clinic audit logs & aggregate analytics | Cannot approve clinical SOAP notes or prescribe medications (unless dual-assigned Doctor role) | Clinic configuration, staff roster, clinic audit logs; clinical note viewing policy `UNKNOWN` (needs privacy decision) | Owns clinic operations within assigned tenant only |
| **Doctor** | Consultation documentation, editing, review & approval | Create/edit encounters, trigger AI draft generation, inspect transcript evidence & safety alerts, edit SOAP & billing codes, **explicitly approve/sign** notes & Rx, export approved records | Cannot alter immutable already-approved note versions (edits spawn new draft); cannot manage platform tenants | Patients and encounters within authorized clinic(s) | **Sole clinical approval authority**; accountable for final signed note |
| **Receptionist** | Patient registration, scheduling & administrative intake | Register/update patient demographics, create intake encounter shells, manage visit queue/status | Cannot edit clinical assessments/plans, cannot view/modify AI draft reasoning if restricted, cannot approve notes or prescribe | Patient demographics, visit metadata, encounter status (`intake` / `completed`) | Administrative front-desk boundary; zero clinical sign-off |
| **Patient** | Self-service intake & permitted record access | Submit pre-visit symptom/demographic intake (if enabled), view/download **approved** visit summaries or prescriptions shared by clinic | Cannot view unapproved AI drafts, internal uncertainty flags, or other patients' records; cannot edit clinical records | Strictly own demographics and explicitly released approved summaries/prescriptions | Read/intake boundary for own records only |

**Undecided Permission Boundaries (`UNKNOWN`):**
- Whether Clinic Admins can view raw patient clinical notes by default or only metadata/audit logs.
- Whether Super Admins have break-glass PHI access or zero PHI access.
- Whether Receptionists can trigger audio upload/transcription on behalf of a Doctor or only demographic intake.
- Whether Patients register accounts directly or receive time-limited clinic portal links.

---

## 3. Core User Journey (Current vs. Target)

| Stage | Target Workflow Step | Current Repository Status | Notes from Source Code |
|---|---|---|---|
| 1 | Patient information capture | `VERIFIED IMPLEMENTED` | `PatientForm.tsx` captures name, age, sex, location, history, meds, allergies (missing `encounterType` input field). |
| 2 | Manual transcript or voice input | `VERIFIED IMPLEMENTED` | `TranscriptInput.tsx`: textarea + 6 sample scenarios + Web Speech (`en-US` only) + 25 MB audio upload. |
| 3 | Speech-to-text when voice is used | `PARTIALLY IMPLEMENTED` | Browser Web Speech writes text directly (`en-US` only); uploaded audio goes inline base64 to `gemini-3.6-flash` inside `POST /api/medscribe/generate`. Dedicated ASR adapter (`PROPOSED`) not built. |
| 4 | Clinical information extraction | `PARTIALLY IMPLEMENTED` | Implicit inside Gemini prompt or regex branches in `offlineLocalEngine.ts` (`LEGACY`). Dedicated IE / concept normalizer not integrated. |
| 5 | Structured SOAP draft | `PARTIALLY IMPLEMENTED` | Generated by `server.ts` / `offlineLocalEngine.ts`, but immediately labelled `"Verified"` in `SOAPNoteHeader.tsx` rather than `"AI Draft"`. |
| 6 | Evidence & safety verification | `PARTIALLY IMPLEMENTED` | 9-rule deterministic `drugInteractionChecker.ts` + Gemini `safety_alerts` exist; **claim-level transcript quotes/spans & faithfulness verifier do NOT exist**. |
| 7 | Missing-information identification | `PARTIALLY IMPLEMENTED` | `documentation_confidence.*.missing_information` and `meta.uncertainty_flagged` exist from generator self-report; not independently verified. |
| 8 | Doctor editing and review | `PARTIALLY IMPLEMENTED` | Inline editing exists for core text & Rx rows; cannot edit differential diagnoses, diagnostic tests ordered, `rx.duration`, or billing codes. |
| 9 | Explicit doctor approval | `PROPOSED` (Missing) | **Not implemented.** `handleSaveEncounter` saves directly as `status: 'finalized'` with zero clinician sign-off. |
| 10 | Immutable approved note | `PROPOSED` (Missing) | **Not implemented.** No versioning, no content hash, no immutability lock. |
| 11 | Permitted export | `PARTIALLY IMPLEMENTED` | Plain-text EHR copy, browser Print Rx (`PrintPrescriptionModal`), and client FHIR R4 JSON (`FHIRExportModal` hardcodes `status: 'final'`). Not gated by approval. |

---

## 4. Functional Requirements

| ID | Requirement Area | Description (`PROPOSED` Target Behavior) | Current Status |
|---|---|---|---|
| FR-01 | **Patient registration & demographics** | Create/search/update clinic-scoped patient records in PostgreSQL; capture name, DOB/age, sex, clinic, history, meds, allergies, encounter type. | `PARTIALLY IMPLEMENTED` (form exists; no DB/search) |
| FR-02 | **Consultation input** | Support creating encounters linked to a patient and clinic; preserve draft state across sessions. | `PARTIALLY IMPLEMENTED` (single-session state only) |
| FR-03 | **Manual transcript entry** | Enter/paste/edit consultation text with word/char counts; manual transcript must bypass ASR. | `VERIFIED IMPLEMENTED` (bypass needs formalization in pipeline) |
| FR-04 | **Voice recording & audio upload** | Record consultation audio in browser and upload standard audio files via presigned/multipart upload with format/size validation. | `PARTIALLY IMPLEMENTED` (25 MB upload via base64 JSON; Web Speech `en-US` only) |
| FR-05 | **Speech-to-text (ASR)** | Transcribe audio via replaceable `ASRAdapter` benchmarked on Whisper / IndicConformer; store raw transcript + version. | `PARTIALLY IMPLEMENTED` (Gemini inline audio / Web Speech only) |
| FR-06 | **Multilingual input** | Support English, Hindi, Marathi, and Hindi-English code-switching (plus Spanish already in UI/prompts) with evaluated ASR & clinical output fidelity. | `PARTIALLY IMPLEMENTED` (EN/ES UI; Gemini multilingual prompt; HI/MR/Hinglish unverified) |
| FR-07 | **Clinical entity extraction** | Extract symptoms, diagnoses, vitals, meds, dosages, allergies, labs with status (present/absent/uncertain) & temporality. | `PARTIALLY IMPLEMENTED` (implicit in SOAP generation; no standalone IE module) |
| FR-08 | **SOAP generation** | Generate structured Subjective, Objective, Assessment, Plan drafts via `SOAPGeneratorAdapter` with zero fabricated facts. | `VERIFIED IMPLEMENTED` (via Gemini; adapter & Qwen benchmark `PROPOSED`) |
| FR-09 | **Clinical verification** | Verify generated claims against source transcript spans via `FaithfulnessVerifierAdapter`; flag unsupported statements. | `PROPOSED` |
| FR-10 | **Uncertainty detection** | Flag ambiguous/uncertain claims distinctly without inventing defaults or treating missing evidence as contradiction. | `PARTIALLY IMPLEMENTED` (`meta.uncertainty_flagged` boolean only) |
| FR-11 | **Missing information** | Identify missing clinically expected details per SOAP section and display actionable prompts to the clinician. | `PARTIALLY IMPLEMENTED` (`missing_information[]` array rendered in tooltip) |
| FR-12 | **Drug interaction & allergy alerts** | Detect drug-drug, drug-condition, duplicate Rx, and allergy conflicts deterministically on the server; flag unchecked meds explicitly. | `VERIFIED IMPLEMENTED` (client-side 9-rule engine; server migration `PROPOSED`) |
| FR-13 | **Documentation completeness** | Compute and display section/overall documentation support scores clearly distinguished from diagnostic certainty. | `VERIFIED IMPLEMENTED` (self-reported by generator) |
| FR-14 | **ICD-10 / CPT suggestions** | Suggest diagnostic and E/M billing codes with confidence/rationale; allow doctor editing; label `"Verify before billing"`. | `PARTIALLY IMPLEMENTED` (read-only display; no edit or disclaimer) |
| FR-15 | **Doctor review** | Provide dedicated review workspace showing AI draft alongside transcript evidence spans, safety flags, and inline editors for all fields. | `PARTIALLY IMPLEMENTED` |
| FR-16 | **Approval & version history** | Enforce explicit Doctor approval creating immutable note version + SHA-256 content hash + approver metadata; subsequent edits spawn new draft. | `PROPOSED` |
| FR-17 | **Encounter history** | Search, filter, load, and compare server-persisted encounters and version histories across sessions/devices. | `PARTIALLY IMPLEMENTED` (`localStorage` `LEGACY` modal) |
| FR-18 | **FHIR R4 export** | Export valid HL7 FHIR R4 Bundle (`Patient`, `Encounter`, `Condition`, `MedicationRequest`, `Composition`) strictly for exact approved versions. | `PARTIALLY IMPLEMENTED` (un-gated client converter with `rx.duration` bug) |
| FR-19 | **Authentication & authorization** | Authenticate users securely and enforce 5-role RBAC + clinic tenant isolation across UI and API. | `PROPOSED` |
| FR-20 | **Clinic administration** | Manage clinic settings, prescription header branding, staff onboarding, and clinic-level analytics. | `PARTIALLY IMPLEMENTED` (local analytics modal only) |
| FR-21 | **Audit logging** | Record immutable audit events for auth, read, generate, edit, approve, export, and admin changes. | `PROPOSED` |

---

## 5. Non-Functional Requirements (`PROPOSED` unless noted)

| Category | Requirement | Current Status & Gap |
|---|---|---|
| **Reliability** | Graceful online API error handling, idempotent writes, structured retries, and zero silent data loss (without `LEGACY` fake-clinical offline synthesis). | `PARTIALLY IMPLEMENTED` (current catch block silently swaps in `offlineLocalEngine.ts`) |
| **Performance** | Track p50/p95 latency for ASR, clinical IE, SOAP generation, and DB queries; keep UI interactive with streaming/job status for long audio. | `UNKNOWN` (no telemetry or latency benchmarks exist) |
| **Security** | HTTPS in transit, encrypted DB/storage at rest, server-only secrets, Zod input validation, sanitized errors, rate limiting, CORS allowlist. | `PARTIALLY IMPLEMENTED` (`GEMINI_API_KEY` isolated; no auth, validation, or rate limiting) |
| **Privacy** | Zero PHI in `localStorage`, logs, or URLs; tenant isolation; data retention controls. | `PARTIALLY IMPLEMENTED` (synthetic-only posture; `localStorage` currently stores encounters) |
| **Maintainability** | Modular server architecture, typed adapters, strict TypeScript (`tsc --noEmit`), clean design tokens, full i18n wiring. | `PARTIALLY IMPLEMENTED` (frontend modularized; `server.ts` monolithic; partial i18n) |
| **Scalability** | Stateless Express API on Render + Neon pooled PostgreSQL + decoupled async/worker or inference service for heavy GPU models. | `PROPOSED` |
| **Accessibility** | Keyboard focus traps, `Escape` handling, ARIA dialog roles, WCAG AA contrast across light/dark surfaces. | `PARTIALLY IMPLEMENTED` (modals have focus traps/ARIA; contrast & full audit pending) |
| **Observability** | Structured request/error logging (redacting PHI), correlation IDs, health/readiness endpoints, model-run telemetry. | `PARTIALLY IMPLEMENTED` (`GET /api/health` + `console.error` only) |
| **API Reliability** | Versioned API (`/api/v1`), strict JSON schemas, explicit HTTP status codes, timeout handling on LLM/ASR calls. | `PARTIALLY IMPLEMENTED` (`POST /api/medscribe/generate` has no timeout or schema validator) |
| **Model Version Traceability** | Every generated draft and approved note stores exact model IDs, checkpoint hashes/versions, prompt/adapter versions, and latency. | `PROPOSED` |
| **Regulatory Compliance** | Formal HIPAA, GDPR, and Indian healthcare regulatory assessment (BAA, consent, DPIA, auditability) prior to handling real PHI. | `PROPOSED` — **not achieved automatically** |
