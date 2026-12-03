# Design System & UI Specification (`docs/DESIGN_SYSTEM.md`)

> **Canonical Reference:** [PROJECT_BRAIN.md](../PROJECT_BRAIN.md)
> **Historical Precedent:** Reconciles [design.md](../design.md) and [ui-dna.md](../ui-dna.md) against the actual CSS and React components.

---

## 1. Brand & Visual Identity

### Current Implementation (`VERIFIED IMPLEMENTED`)
- **Active Brand Lockup in Code:** **MedScribe** (`text-slate-800 font-bold`) + **Lite** (`text-blue-600 font-extrabold`) with `Stethoscope` icon inside a `bg-blue-600` circle (`Header.tsx`, `LandingPage.tsx`).
- **Residual Strings Found in Audit (`VERIFIED IMPLEMENTED`):**
  - `App.tsx` line 338 footer: `"Powered by Gemini 3.6 Flash • Bento Grid Edition"`
  - `SOAPNoteView.tsx` lines 57, 60 skeleton: `"Generating Clinical Bento SOAP Note..."` and `"Gemini 3.6 Engine"`
  - `LandingPage.tsx` lines 220, 287: `"Gemini 3.6 Flash Engine"` / `"Standard Gemini 3.6 Flash SOAP generation"`
  - `src/i18n/locales/en.ts` & `es.ts`: `"Gemini 3.6 Flash"` and `"Bento"` references
  - (Despite Phase 1 `todo.md` claiming de-branding was complete, only `Header.tsx` and `index.html` were cleaned.)

### Brand Alignment Decision Needed (`UNKNOWN`)
- Unify UI branding from `MedScribe Lite` to `MedScribeAI` (or keep `MedScribe Lite` as a sub-brand) — tracked in [docs/DECISIONS_AND_OPEN_QUESTIONS.md](DECISIONS_AND_OPEN_QUESTIONS.md).

---

## 2. Verified CSS Tokens & Component Classes (`src/index.css`)

Tailwind CSS v4 `@theme` tokens (`VERIFIED IMPLEMENTED` in [src/index.css](../src/index.css)):

| Token | Value | Usage |
|---|---|---|
| `--color-brand-50` .. `--color-brand-700` | `#eff6ff`, `#dbeafe`, `#bfdbfe`, `#3b82f6`, `#2563eb`, `#1d4ed8` | Primary Royal Blue brand & focus accents |
| `--color-clinical-subjective-bg / text` | `#eff6ff` / `#1d4ed8` | Subjective (S) section |
| `--color-clinical-objective-bg / text` | `#ecfdf5` / `#047857` | Objective (O) section |
| `--color-clinical-assessment-bg / text` | `#eef2ff` / `#4338ca` | Assessment (A) section |
| `--color-clinical-plan-bg / text` | `#f0fdfa` / `#0f766e` | Plan (P) section |
| `--color-clinical-alert-bg / text` | `#fffbeb` / `#b45309` | Warnings / Missing info |
| `--color-clinical-danger-bg / text` | `#fef2f2` / `#b91c1c` | Errors / Recording / Contraindications |
| `--font-sans` | `Inter, system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif` | Primary UI typography |
| `--font-mono` | `'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace` | Vitals, transcripts, ICD-10/CPT codes, FHIR JSON |

Reusable `@layer components` utility classes (`VERIFIED IMPLEMENTED`):
- **Buttons:** `.btn-primary`, `.btn-secondary`, `.btn-outline`, `.btn-danger`, `.btn-teal`
- **Badges:** `.badge-brand`, `.badge-success`, `.badge-warning`, `.badge-danger`
- **Surfaces:** `.card-base` (`rounded-3xl bg-white border`), `.card-interactive`, `.modal-overlay`, `.modal-container` (`bg-slate-900 border-slate-700`)

---

## 3. Existing Component & Surface Audit (`VERIFIED IMPLEMENTED`)

| Component | Surface Theme | Responsive & Accessibility Notes | Known Visual / Functional Issues |
|---|---|---|---|
| `Header.tsx` | Light (`bg-white`) | Sticky `h-16`, responsive hiding (`hidden md:flex` status bar). Includes `EN`/`ES` switcher. | Displays `Offline Engine Active` / `Cloud Gemini API` toggle (`LEGACY`). |
| `LandingPage.tsx` | Light (`bg-slate-50`) + Dark preview card (`bg-slate-900`) | Responsive 3-col grids for Problem & Pricing. | Shows `₹0 / ₹199 / ₹499` (contradicts `prd.md` `$0 / $19 / $49`); Request Access form is frontend-only. |
| `PatientForm.tsx` | Light (`rounded-3xl bg-white`) | Collapsible header, 4-col top grid, 3-col textarea grid. | Uses `sex` only; `encounterType` from `PatientInfo` has no input control. |
| `TranscriptInput.tsx` | Light + Dark skeleton (`bg-slate-900`) | Responsive toolbar; 25 MB upload preview; `animate-pulse` recording badge. | Non-English banner only shows when `isOfflineMode` is true (`LEGACY`). |
| `SOAPNoteView.tsx` + `SOAPNoteHeader` + `SOAPNoteTabs` | Light (`bg-white` / `bg-slate-50`) | Tab bar switches `all / S / O / A / P`. | **Clinical safety bug:** green `"Verified"` badge shown immediately on AI draft before doctor approval. |
| `SubjectiveSection`, `ObjectiveSection`, `AssessmentSection` | Light (`.card-base`) | 2-col and 3-col grids. | `AssessmentSection` cannot inline-edit `differential_diagnoses`. |
| `PlanSection.tsx` | **Dark (`bg-slate-900 text-white`)** | Responsive table + 3-col bottom grid. | Surface mismatch inside light SOAP workspace; cannot edit `diagnostic_tests_ordered` or `rx.duration`. |
| `DocumentationConfidenceBadge.tsx` | Color-coded badge + Dark popover (`bg-slate-900`) | Hover + click toggle (`>=85%` emerald, `70-84%` amber, `<70%` red). | Popover lacks explicit Escape close or click-outside dismissal. |
| `SafetyAlertsPanel.tsx` | Light / Amber / Orange tinted cards | `motion` hover spring (`whileHover`), `tabIndex={0}`. | `meta.time_saved_estimate_minutes` defaults to hardcoded `12`. |
| `BillingCodingPanel.tsx` | Light (`bg-white`) | 2-col grid (ICD-10 & CPT) + Copy button. | Read-only; **missing `"Verify before billing"` warning**. |
| `EncounterHistoryModal`, `ClinicAnalyticsModal`, `PrintPrescriptionModal` | Dark (`.modal-container`, `bg-slate-900/950`) | `motion` transitions, Escape key, Tab focus trap, `aria-modal="true"`. | `PrintPrescriptionModal` dark background in UI (no dedicated `@media print` light stylesheet in `index.css`!) and hardcoded `"Physician Approved"` footer. |
| `FHIRExportModal.tsx` | Light shell (`bg-white`) + Dark JSON preview (`bg-slate-900`) | Escape key, `aria-modal="true"`. | Missing Tab focus trap compared to the other 3 modals. |

**Light/Dark Theme Support:** There is **no user-selectable light/dark theme toggle**. The app is light-themed with several hardcoded dark (`slate-900`) modals/cards.

---

## 4. Proposed Design Direction (`PROPOSED`)

1. **Draft vs. Approved Visual Hierarchy:**
   - Replace immediate `"Verified"` / `"Physician Approved"` badges with explicit status pills: **`AI Draft — Requires Doctor Review`** (Amber) vs. **`Doctor Approved (vN)`** (Emerald with timestamp & approver name).
2. **Evidence Grounding UI (`PROPOSED`):**
   - Inline provenance chips on extracted claims linking to highlighted spans in a side-by-side or drawer transcript view.
   - Distinct visual tagging for `AI-Extracted` vs. `Clinician-Edited` vs. `Uncertain / Missing`.
3. **Cohesive Surfaces & Print Styles (`PROPOSED`):**
   - Harmonize `PlanSection.tsx` and modals to clinical light surfaces (preserving dark code blocks only for raw JSON), and add explicit `@media print` light-paper styles in `src/index.css` for `PrintPrescriptionModal`.
4. **Full i18n Completion (`PROPOSED`):**
   - Wire `useTranslation()` into every component (all keys in `en.ts`/`es.ts` are currently partially unused) and remove hardcoded `Gemini 3.6` / `Bento` strings.
5. **Billing Guardrail UI (`PROPOSED`):**
   - Add prominent `"Suggested Codes — Verify before billing"` banner and inline edit controls in `BillingCodingPanel.tsx`.
