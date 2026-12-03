# Security & Clinical Safety Specification (`docs/SECURITY_AND_CLINICAL_SAFETY.md`)

> **Canonical Reference:** [PROJECT_BRAIN.md](../PROJECT_BRAIN.md) | **Root Policy:** [SECURITY.md](../SECURITY.md)

---

## 1. Non-Negotiable Clinical Safety Invariants

MedScribeAI is a **clinical documentation assistant**, NOT an autonomous diagnostic or prescribing system.

1. **No Fabricated Clinical Information:**
   - Never invent symptoms, diagnoses, vital signs, physical exam findings, medication names, dosages, routes, frequencies, durations, allergies, laboratory values, treatment instructions, or follow-up instructions.
   - Missing information MUST remain missing (explicitly marked as `"Not documented"`, `"Not performed/documented"`, or listed in `missing_information`).
2. **Evidence Grounding (`PROPOSED` Target Requirement):**
   - Every extracted or generated clinical fact must be traceable to: original transcript, transcript version, exact source quote/span, normalized value, present/absent/uncertain status, temporality, and speaker/experiencer where available.
   - Clinician-entered facts must be explicitly distinguished from AI-extracted facts.
3. **Uncertainty & Missing-Evidence Semantics:**
   - Flag uncertain information rather than guessing.
   - Missing evidence must NEVER be automatically interpreted as a negative finding or contradiction.
4. **Doctor Approval Gate (`PROPOSED` — Critical Gap in Current Repo):**
   - AI output is **always a DRAFT** until explicitly reviewed and signed off by an authorized Doctor.
   - Target design requires: immutable approved note versions, version IDs, SHA-256 content hashes, approver identity + timestamp, audit history, new draft versions for post-approval edits, and exports restricted to the exact approved version.
   - **Current Defect (`VERIFIED IMPLEMENTED`):** Today's `SOAPNoteHeader.tsx` displays a green `"Verified"` badge immediately upon AI generation, `PrintPrescriptionModal.tsx` prints `"MedScribe Lite Generated & Physician Approved"`, `FHIRExportModal.tsx` exports `Composition.status = 'final'`, and `App.tsx` saves encounters as `status: 'finalized'` with zero clinician approval step.
5. **Billing Code Guardrail (`PROPOSED` — Gap in Current Repo):**
   - ICD-10 and CPT suggestions must be **editable**, clearly labelled as **AI suggestions**, and prominently marked **"Verify before billing"**.
   - **Current Defect (`VERIFIED IMPLEMENTED`):** `BillingCodingPanel.tsx` is read-only and has no `"Verify before billing"` warning.

> **Multi-Worktree Remediation Update (2026-12-03):** The defects audited on `feature/developer-a-a1-online-only` below are addressed in independently verified feature branches awaiting coordinator review/integration: `work/backend-clinical-platform` (JWT/bcrypt auth, clinic RBAC, Zod validation, rate limiting, sanitized 500 errors, immutable approved-version SQL trigger, append-only audit logs), `work/frontend-clinical-workflow` (removal of `"Verified"`/`"Physician Approved"`/`localStorage` PHI, `"AI Draft"` status, `"Verify before billing"`, Evidence tab, FHIR `preliminary`/`final` binding & `rx.duration` fix), and `work/clinical-ie-verifier` (20/20 adversarial clinical safety regression suite). Live Neon DB (`DATABASE_URL`), TLS ingress, and formal regulatory sign-off remain pending.

---

## 2. Current Security Posture Audit (`feature/developer-a-a1-online-only` Baseline vs. `work/*` Branches)

Audited directly against `server.ts`, `src/**`, `.env.example`, `.gitignore`, and `SECURITY.md`:

| Control | Current Status | Evidence / Gap |
|---|---|---|
| **API Key Isolation** | `VERIFIED IMPLEMENTED` | `GEMINI_API_KEY` is read in `server.ts` (`process.env.GEMINI_API_KEY`), never exposed to Vite client bundle; `.env` is in `.gitignore`. |
| **Prompt Injection Isolation** | `VERIFIED IMPLEMENTED` | `server.ts` wraps `patientInfo` and `transcript` in `<patient_demographics>` and `<clinical_transcript>` boundary tags with explicit data-only system instructions. |
| **Error Message Sanitization** | `PARTIALLY IMPLEMENTED` | `server.ts` omits stack traces, **but** line 218 returns `details: err?.message || String(err)` to HTTP clients (contradicts `SECURITY.md` claim of full sanitization). |
| **Authentication & RBAC** | **MISSING (`PROPOSED`)** | Zero authentication or role enforcement on UI or Express endpoints. |
| **Input Schema Validation** | **MISSING (`PROPOSED`)** | `POST /api/medscribe/generate` checks only `!transcript && !audioBase64`; no Zod/type validation on `patientInfo` or `audioMimeType`, and allows 50 MB JSON bodies. |
| **Rate Limiting & Security Headers** | **MISSING (`PROPOSED`)** | No `helmet`, no `express-rate-limit`, no explicit CORS allowlist configuration. |
| **Client Storage PHI Risk** | **`LEGACY` Risk** | `App.tsx` persists unencrypted `EncounterRecord[]` in `localStorage` (`medscribe_lite_encounters_v1`). Strictly limited to synthetic scenarios today (`SECURITY.md`), must be removed for online-only PHI readiness. |
| **Environment Loading** | **Gap** | `dotenv` is in `package.json` but never imported in `server.ts`; `PORT` is hardcoded to `3000`. |
| **Prescription ID Generation** | **Minor Gap** | `PrintPrescriptionModal.tsx` generates `RX-${Math.floor(100000 + Math.random() * 900000)}` client-side without persistence or uniqueness guarantees. |

---

## 3. Compliance Posture (`PROPOSED`)

- **Current Scope:** **Synthetic / demonstration data ONLY.** Zero real PHI/PII may be entered, stored in `localStorage`, committed to Git, or sent to unapproved endpoints.
- **Regulatory Position:** HIPAA (US), GDPR (EU), and Indian healthcare/privacy frameworks (e.g., DPDP Act 2023, ABDM/DISHA guidelines) are **matters requiring formal legal, organizational, and technical assessment** — including BAAs with cloud/LLM providers, encryption key management, consent workflows, and data residency decisions. **Compliance is NOT automatically achieved by any code currently in this repository.**
