# MedScribeAI (Codebase Package: `medscribe-lite`)

> **Start Here:** Read [PROJECT_BRAIN.md](PROJECT_BRAIN.md) first, followed by [CHANGES.md](CHANGES.md) and the [docs/](docs/PRD.md) architecture & product suite.
> **Approved Direction:** **ONLINE-ONLY APPLICATION.** Offline-first / browser-local engine / `localStorage` encounter storage currently present in the codebase are **`LEGACY`** and slated for removal/replacement (see [CHANGES.md](CHANGES.md)).

> **AI-assisted primary care clinical documentation and safety assistant** transforming patient intake and consultation transcripts/audio into structured SOAP notes, deterministic drug interaction alerts, documentation confidence scores, ICD-10/CPT suggestions, and HL7 FHIR R4 bundles. *Clinical documentation assistant only — not an autonomous diagnostic or prescribing system.*

---

## 📚 Project Brain & Documentation

- **[PROJECT_BRAIN.md](PROJECT_BRAIN.md)** — Canonical source of truth (Current vs. Proposed architecture, workflows, safety invariants, team split)
- **[CHANGES.md](CHANGES.md)** — Current-to-target change register and status tracker
- **[docs/PRD.md](docs/PRD.md)** — Product Requirements Document
- **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** — Current vs. Target Architecture & Mermaid diagrams
- **[docs/AI_MODEL_REGISTRY.md](docs/AI_MODEL_REGISTRY.md)** — AI/ML strategy, benchmarking plan & model inventory
- **[docs/API_CONTRACTS.md](docs/API_CONTRACTS.md)** — Current (`POST /api/medscribe/generate`) & target `/api/v1` contracts
- **[docs/DATA_MODEL.md](docs/DATA_MODEL.md)** — Current TypeScript types & proposed Neon PostgreSQL schema
- **[docs/SECURITY_AND_CLINICAL_SAFETY.md](docs/SECURITY_AND_CLINICAL_SAFETY.md)** — Clinical safety invariants & security audit
- **[docs/ROADMAP.md](docs/ROADMAP.md)** — Phased execution roadmap (Phases 0–10)
- **[docs/DECISIONS_AND_OPEN_QUESTIONS.md](docs/DECISIONS_AND_OPEN_QUESTIONS.md)** — Recorded ADRs & open technical questions

---

## 🌟 Current Implemented Features (`VERIFIED IMPLEMENTED`)

- **Clinical Consultation Scribing**: Transforms manual transcripts, live Web Speech dictation (`en-US`), or uploaded audio files (up to 25 MB) via `POST /api/medscribe/generate` (`gemini-3.6-flash`) into structured SOAP notes (Subjective, Objective, Assessment, Plan).
- **Pre-populated Synthetic Scenarios**: 6 sample clinical scenarios (5 English + 1 Spanish consultation) in [src/data/sampleScenarios.ts](src/data/sampleScenarios.ts).
- **Deterministic Drug Interaction Engine**: Detects curated high/medium drug-drug interactions, drug-condition contraindications (9 rules in [src/data/drugInteractions.ts](src/data/drugInteractions.ts)), duplicate prescriptions, allergy conflicts, and unchecked medications.
- **Documentation Confidence Scoring**: Displays overall and per-section completeness badges with reasoning tooltips and missing-information checklists.
- **HL7 FHIR R4 JSON Export**: Client-side bundle generation (`Patient`, `Encounter`, `Condition`, `MedicationRequest`, `Composition`) in [src/utils/fhirConverter.ts](src/utils/fhirConverter.ts).
- **ICD-10 & CPT Billing Suggestions**: Read-only AI coding suggestions with copy-to-clipboard (`BillingCodingPanel.tsx`). *(Making codes editable with "Verify before billing" is tracked in [CHANGES.md](CHANGES.md)).*
- **Offline / Local Model Mode (`LEGACY`)**: Currently implemented via `src/utils/offlineLocalEngine.ts`, header toggle, and `localStorage` (`medscribe_lite_encounters_v1`). Retained only until replaced by online PostgreSQL persistence and online-only error handling.

---

## 🚀 Quick Start

### Prerequisites
- Node.js (v18+; CI runs Node 20)
- npm

### Installation & Setup

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Configure environment variables**:
   Create a `.env` file in the project root (see [.env.example](.env.example)) and export `GEMINI_API_KEY` in your environment:
   ```env
   GEMINI_API_KEY=your_gemini_api_key_here
   APP_URL=http://localhost:3000
   ```
   *(Note: `server.ts` currently hardcodes port `3000` and does not invoke `dotenv.config()` directly.)*

3. **Run the development server**:
   ```bash
   npm run dev
   ```
   Open `http://localhost:3000` in your browser.

4. **Run Type-Check & Tests**:
   ```bash
   npm run lint
   npm test
   ```

5. **Build for Production**:
   ```bash
   npm run build
   NODE_ENV=production npm start
   ```

---

## 📸 Application Screenshots

### Patient Intake & Consultation Interface
![Patient Intake Interface](Screenshots/Screenshot%202026-08-17%20211450.png)

### Clinical Notes Generation & SOAP Formatting
![Clinical Notes Generation](Screenshots/Screenshot%202026-08-17%20212058.png)

### Safety Copilot & Drug Interaction Checking
![Safety Copilot Interface](Screenshots/Screenshot%202026-08-17%20212110.png)

### Documentation Confidence Scoring & Verification
![Confidence Scoring](Screenshots/Screenshot%202026-08-17%20212124.png)

### FHIR Export & Billing Code Suggestions
![FHIR Export & Billing](Screenshots/Screenshot%202026-08-17%20212156.png)

---

## 🔒 Security & Privacy

MedScribeAI is currently a **synthetic/demonstration clinical documentation prototype** (see [SECURITY.md](SECURITY.md) and [docs/SECURITY_AND_CLINICAL_SAFETY.md](docs/SECURITY_AND_CLINICAL_SAFETY.md)):
- `GEMINI_API_KEY` is isolated server-side in [server.ts](server.ts) and never bundled to the client.
- Do **not** enter real Patient Health Information (PHI/PII) into the current build; browser `localStorage` persistence (`LEGACY`) is unencrypted and authentication/RBAC are not yet implemented.
- Offline-first / zero-network mode (`src/utils/offlineLocalEngine.ts`) is **`LEGACY`** and deprecated under the approved **online-only** product direction.

---

## 📄 License

This project is licensed under the MIT License — see the [LICENSE](LICENSE) file for details.
