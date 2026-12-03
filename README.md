# MedScribeAI (Codebase Package: `medscribe-lite`)

> **Start Here:** Read [PROJECT_BRAIN.md](PROJECT_BRAIN.md) first, followed by [CHANGES.md](CHANGES.md) and the [docs/](docs/PRD.md) architecture & product suite.
> **Approved Direction:** **ONLINE-ONLY APPLICATION.** Offline engines and browser `localStorage` PHI persistence have been permanently removed (see [CHANGES.md](CHANGES.md)).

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

- **Clinical Consultation Scribing**: Supports both first-class **manual text entry** and **audio uploads (up to 10 MB / 16 MB JSON envelope)** via `/api/v1/*` and `/api/medscribe/generate` into structured SOAP notes (Subjective, Objective, Assessment, Plan).
- **Pre-populated Synthetic Scenarios**: 6 sample clinical scenarios (5 English + 1 Spanish consultation) in [src/data/sampleScenarios.ts](src/data/sampleScenarios.ts).
- **Clinical IE, Evidence Verification & Deterministic Drug Safety**: Claim-level transcript verification (`SUPPORTED` / `NOT_ESTABLISHED` / `CONTRADICTED`), curated drug-drug/allergy checks, and mandatory clinician review before approval.
- **Doctor Approval Gate & Fail-Closed FHIR R4 Export**: Explicit `"AI Draft"` -> `in_review` -> Doctor Approve / Reject bound to `noteVersionId` and SHA-256 `contentHash`; FHIR export fails closed on unapproved versions or server errors.
- **Editable ICD-10 & CPT Billing Suggestions**: Editable coding table marked `"Verify before billing"` (`BillingCodingPanel.tsx`).
- **Online PostgreSQL & Stateless Inference Architecture**: Modular Express server ([server.ts](server.ts), `server/**`) with JWT/RBAC, PostgreSQL migrations (`migrations/001..004`), and stateless Python inference (`inference/**`). *(Live Neon DB execution, live Gemini/GPU runs, and clinician validation remain external verification prerequisites.)*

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
   Create a `.env` file in the project root (see [.env.example](.env.example)) and set at minimum `GEMINI_API_KEY` (and `DATABASE_URL` + `AUTH_SECRET` for PostgreSQL persistence & auth).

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

MedScribeAI is an **online-only AI-assisted clinical documentation platform** using synthetic test data in this repository (see [SECURITY.md](SECURITY.md) and [docs/SECURITY_AND_CLINICAL_SAFETY.md](docs/SECURITY_AND_CLINICAL_SAFETY.md)):
- `GEMINI_API_KEY`, `DATABASE_URL`, and `AUTH_SECRET` are isolated server-side and never exposed to client code.
- Zero patient PHI is persisted in browser `localStorage`; sessions hold tokens in memory only.
- Independent clinician validation and formal regulatory compliance review are required before any live patient use.

---

## 📄 License

This project is licensed under the MIT License — see the [LICENSE](LICENSE) file for details.
