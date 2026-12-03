# Technical Architecture (`docs/ARCHITECTURE.md`)

> **Canonical Reference:** [PROJECT_BRAIN.md](../PROJECT_BRAIN.md) | **Change Register:** [CHANGES.md](../CHANGES.md)
> **Historical Precedent:** Root [architecture.md](../architecture.md) is preserved for historical context (it reflects pre-Phase-2 line counts and omits tests/modular components added later).

---

## PART A — CURRENT IMPLEMENTED ARCHITECTURE (`VERIFIED IMPLEMENTED`)

### A.1 Stack & Runtime Topology
- **Frontend:** React `^19.0.1`, TypeScript `~5.8.2`, Vite `^6.2.3`, Tailwind CSS `^4.1.14` (`@tailwindcss/vite`), `motion ^12.23.24`, `lucide-react ^0.546.0`.
- **Backend:** Express `^4.21.2` in single-file [server.ts](../server.ts) (243 lines), running on hardcoded `PORT = 3000` (`0.0.0.0`).
  - In non-production (`process.env.NODE_ENV !== 'production'`), Express mounts Vite dev middleware (`createViteServer`).
  - In production (`NODE_ENV === 'production'`), Express serves static files from `dist/` and falls back to `dist/index.html`.
- **AI Integration:** `@google/genai` (`^2.4.0`) inside `server.ts` calling model `'gemini-3.6-flash'` (`temperature: 0.1`, `responseMimeType: 'application/json'`). Requires `GEMINI_API_KEY` in `process.env` (note: `dotenv` is in `package.json` but **not** imported/called in `server.ts`).
- **State & Persistence:** React component state in [src/App.tsx](../src/App.tsx), `LanguageContext` in [src/i18n/LanguageContext.tsx](../src/i18n/LanguageContext.tsx), and browser `localStorage`:
  - `medscribe_lite_encounters_v1` (`EncounterRecord[]`) — **`LEGACY`**
  - `medscribe_lite_language_v1` (`'en' | 'es'`)
- **Legacy Offline Stack (`LEGACY`):**
  - [src/utils/offlineLocalEngine.ts](../src/utils/offlineLocalEngine.ts): deterministic keyword/regex SOAP synthesizer (`generateOfflineSOAPNote`), triggered by the header `isOfflineMode` toggle or automatically inside `App.tsx` `catch` when `/api/medscribe/generate` fails.
  - [src/utils/languageDetector.ts](../src/utils/languageDetector.ts): Spanish accent/keyword regex detector (`isNonEnglishTranscript`).
- **Clinical Utilities:**
  - [src/utils/drugInteractionChecker.ts](../src/utils/drugInteractionChecker.ts) + [src/data/drugInteractions.ts](../src/data/drugInteractions.ts): 9 curated rules + allergy check + duplicate check + unchecked-medication alert.
  - [src/utils/fhirConverter.ts](../src/utils/fhirConverter.ts): client-side HL7 FHIR R4 Bundle generator.
- **Testing & CI (`VERIFIED BY TEST`):**
  - Vitest `^4.1.10` (`happy-dom` environment in [vite.config.ts](../vite.config.ts)), `@testing-library/react ^16.3.2`, `@testing-library/jest-dom ^7.0.0`.
  - 7 test files in `src/__tests__/` (46 passing tests). Zero tests for `server.ts`.
  - CI in [.github/workflows/ci.yml](../.github/workflows/ci.yml): `npm ci` -> `npm run lint` -> `npm test` -> `npm run build` on `main`.

### A.2 Diagram 1 — Current System Architecture (`VERIFIED IMPLEMENTED`)

```mermaid
flowchart TB
    subgraph Browser["Browser Client (React 19 + Vite SPA)"]
        LP["LandingPage.tsx (Demo Lead Form)"]
        WS["App.tsx (Workstation State)"]
        PF["PatientForm.tsx"]
        TI["TranscriptInput.tsx (Text / Web Speech en-US / 25MB Audio)"]
        SNV["SOAPNoteView.tsx + soap-note/*"]
        SAP["SafetyAlertsPanel.tsx"]
        BCP["BillingCodingPanel.tsx"]
        MOD["Modals (History / Analytics / Print Rx / FHIR)"]
        DIC["drugInteractionChecker.ts (9 Rules)"]
        FHC["fhirConverter.ts"]
        OLE["offlineLocalEngine.ts (LEGACY Fallback)"]
        LS[("Browser localStorage")]
    end

    subgraph NodeServer["Node.js + Express (server.ts :3000)"]
        HEALTH["GET /api/health"]
        GEN["POST /api/medscribe/generate (50MB JSON limit)"]
        VITE["Vite Middleware (dev) / dist Static (prod)"]
    end

    GEMINI["Google Gemini API (gemini-3.6-flash)"]

    LP -->|currentView state| WS
    WS --> PF
    WS --> TI
    TI -->|"POST /api/medscribe/generate"| GEN
    GEN -->|"Prompt + optional inline audioBase64"| GEMINI
    GEMINI -->|JSON SOAPNote| GEN
    GEN -->|JSON response| WS
    TI -.->|"Offline toggle or API error (LEGACY)"| OLE
    OLE -.-> WS
    WS --> DIC
    DIC --> SAP
    WS --> SNV
    WS --> BCP
    WS --> MOD
    MOD --> FHC
    WS <-->|Read/Write Encounters| LS
    Browser <-->|Static / SPA| VITE
```

### A.3 Diagram 2 — Current Request & Clinical Flow (`VERIFIED IMPLEMENTED`)

```mermaid
sequenceDiagram
    actor User as Clinician / Demo User
    participant UI as TranscriptInput / App.tsx
    participant Offline as offlineLocalEngine (LEGACY)
    participant API as Express server.ts
    participant Gemini as Gemini 3.6 Flash
    participant Checker as drugInteractionChecker

    User->>UI: Enter PatientInfo + Transcript (or Audio <= 25MB)
    alt isOfflineMode == true (LEGACY)
        UI->>Offline: generateOfflineSOAPNote(patientInfo, transcript)
        Offline-->>UI: Local rule-based SOAPNote
    else isOfflineMode == false
        UI->>API: POST /api/medscribe/generate {patientInfo, transcript, audioBase64, audioMimeType}
        alt GEMINI_API_KEY valid & API succeeds
            API->>Gemini: generateContent(model="gemini-3.6-flash", temp=0.1, JSON)
            Gemini-->>API: Raw JSON text
            API-->>UI: Parsed SOAPNote JSON
        else Network / HTTP 500 / Parse error
            API-->>UI: 500 {error, details}
            UI->>Offline: Silent fallback (LEGACY)
            Offline-->>UI: Local rule-based SOAPNote + Error banner
        end
    end
    UI->>Checker: checkDrugInteractions(prescriptions, meds, history, allergies)
    Checker-->>UI: Deterministic SafetyAlerts
    UI-->>User: Render SOAPNote (labelled "Verified"), SafetyAlerts, Billing (read-only)
```

---

## PART B — PROPOSED TARGET ARCHITECTURE (`PROPOSED`)

### B.1 Core Architectural Boundaries (`PROPOSED`)
1. **Frontend (Vercel):** React + TypeScript + Vite SPA. Connects over HTTPS to the Express API. Zero PHI stored in `localStorage`.
2. **Application API (Render):** Modular Express backend preserving our Node/TypeScript core (`routes/`, `controllers/`, `services/`, `repositories/`, `middleware/`, `adapters/`). Owns authentication, RBAC, clinic tenancy, encounter workflow state machine, deterministic drug safety rules, note versioning/hashing, audit logging, and FHIR export.
3. **Database (Neon PostgreSQL):** Primary online system of record (see [docs/DATA_MODEL.md](DATA_MODEL.md)).
4. **Audio / File Storage:** Dedicated object storage (e.g., S3 / Cloudflare R2 / GCS — pending ADR-03) accessed via short-lived signed URLs. Avoids 50 MB JSON base64 payloads.
5. **AI Inference Service & Adapter Layer:**
   - Express interacts with AI models strictly via typed interfaces (`ASRAdapter`, `ClinicalIEAdapter`, `ConceptNormalizerAdapter`, `SOAPGeneratorAdapter`, `FaithfulnessVerifierAdapter`).
   - **FastAPI Microservice Trade-Off:**
     - *Why keep Express as primary API:* Existing codebase, TypeScript types, and team velocity are already in Express; duplicating auth, RBAC, DB CRUD, and business logic in Python adds complexity.
     - *When Python FastAPI is justified:* Open-weight Python model runtimes (`faster-whisper`, `transformers`, `vLLM`/`llama.cpp`, `IndicConformer`, `XLM-R`) require Python + CUDA/PyTorch environments that do not run inside a lightweight Render Node container.
     - *Recommended Boundary:* Keep **Express as the single Application API** on Render, and place Python model serving behind an internal/authenticated **FastAPI (or hosted inference) worker boundary** invoked via HTTP by Express's `InferenceAdapter`. Do NOT move business logic, auth, or DB ownership into FastAPI.
6. **Model Artifacts:** Google Drive is used **during development/Colab experiments only**; production inference must load pinned model artifacts from an appropriate artifact store/registry (e.g., Hugging Face Hub / cloud bucket / container image — pending ADR-02).

### B.2 Diagram 3 — Proposed Target System Architecture (`PROPOSED`)

```mermaid
flowchart TB
    subgraph Client["Frontend SPA (Vercel — React + TS + Vite)"]
        AUTH_UI["Login / Session UI"]
        DASH["Role-Gated Dashboards (Doctor / Receptionist / Admin / Patient)"]
        CAPTURE["Consultation Input (Text / Mic / Audio Upload)"]
        REVIEW["Draft Review, Evidence Span Viewer & Approval Gate"]
    end

    subgraph AppAPI["Application API Service (Render — Modular Express)"]
        AUTH_MW["Auth & RBAC Middleware"]
        ENC_SVC["Encounter & Patient Service"]
        VER_SVC["Note Versioning & SHA-256 Approval Service"]
        SAFE_SVC["Deterministic Drug/Allergy Safety Engine"]
        AUDIT_SVC["Immutable Audit Logger"]
        FHIR_SVC["Approved-Only FHIR R4 Exporter"]
        ADAPTERS["Provider-Independent AI Adapter Layer"]
    end

    subgraph DataLayer["Online Persistence & Storage"]
        NEON[("Neon PostgreSQL (Primary DB)")]
        OBJ[("Audio / File Object Storage")]
    end

    subgraph Inference["AI Inference Boundary (Optional FastAPI / Hosted GPU)"]
        ASR["ASR Adapter (Whisper / IndicConformer)"]
        IE["Clinical IE & Concept Normalizer"]
        SOAP["SOAP Generator (Qwen3-4B / Qwen2.5-1.5B / Reference LLM)"]
        FAITH["Faithfulness Verifier"]
    end

    Client -->|"HTTPS + Auth Token"| AUTH_MW
    Client -->|"Presigned Audio Upload"| OBJ
    AUTH_MW --> ENC_SVC
    AUTH_MW --> VER_SVC
    ENC_SVC <--> NEON
    VER_SVC <--> NEON
    AUDIT_SVC --> NEON
    ENC_SVC --> ADAPTERS
    ADAPTERS -->|"Internal Authenticated HTTP"| Inference
    Inference -.->|"Fetch Audio"| OBJ
    ENC_SVC --> SAFE_SVC
    VER_SVC --> FHIR_SVC
    VER_SVC --> AUDIT_SVC
```

### B.3 Diagram 4 — End-to-End Clinical Data Flow (`PROPOSED`)

```mermaid
flowchart LR
    A["1. Patient Intake (Neon DB)"] --> B{"2. Consultation Input Mode"}
    B -->|"Audio Recording / File"| C["Upload Audio to Object Storage"]
    C --> D["ASR Adapter -> Transcript v1"]
    B -->|"Manual Transcript Text"| E["Save Transcript v1 (Bypass ASR)"]
    D --> F["Optional LangID + Clinical IE + Normalizer"]
    E --> F
    F --> G["SOAP Generator Adapter -> DRAFT Note"]
    G --> H["Faithfulness Verifier + Deterministic Drug/Allergy Engine"]
    H --> I["Doctor Review UI (Evidence Spans + Missing Info + Editable Billing)"]
    I -->|"Doctor Edits"| J["New Draft Revision"]
    J --> I
    I -->|"Doctor Explicit Approval"| K["Immutable Approved Version + SHA-256 Hash + Audit Log"]
    K --> L["Permitted Export (FHIR R4 / Print Rx / EHR)"]
```

### B.4 Diagram 5 — AI Inference Pipeline (`PROPOSED`)

```mermaid
flowchart TD
    IN["Consultation Input"] --> CHECK{"Audio Present?"}
    CHECK -->|"Yes"| ASR["ASR Adapter (faster-whisper / IndicConformer)"]
    CHECK -->|"No (Manual Text)"| NORM_T["Transcript Version Store"]
    ASR --> LANG{"Optional LangID (Only if validated)"}
    LANG --> NORM_T
    NORM_T --> IE["Clinical IE Adapter (Symptoms, Meds, Vitals, Status, Temporality)"]
    IE --> TERM["Concept Normalizer Adapter (ICD-10 / RxNorm / LOINC)"]
    TERM --> SOAP["SOAP Generator Adapter (Strict JSON, No Fabrication)"]
    SOAP --> VERIFY["Faithfulness Verifier Adapter (Claim <-> Transcript Span Check)"]
    VERIFY --> DRUG["Deterministic Drug Interaction & Allergy Engine"]
    DRUG --> OUT["Draft Output (SOAP + Evidence Spans + Uncertainty + Confidence + Missing Info)"]
```

### B.5 Diagram 6 — Doctor Approval and Note-Version Lifecycle (`PROPOSED`)

```mermaid
stateDiagram-v2
    [*] --> Intake: Encounter created
    Intake --> Generating: Transcript/Audio submitted
    Generating --> Draft: AI draft + evidence + alerts saved (vN-draft)
    Draft --> Draft: Doctor edits SOAP or billing codes
    Draft --> Approved: Doctor clicks Explicit Approve & Sign (SHA-256 hash + timestamp + audit log)
    Approved --> Exported: Export FHIR R4 / Print Rx of exact approved version
    Approved --> Draft: Post-approval amendment requested (creates vN+1-draft; vN remains immutable)
```

### B.6 Diagram 7 — Proposed Deployment Topology (`PROPOSED`)

```mermaid
flowchart LR
    USER["Clinician / Admin / Patient Browser"] -->|HTTPS| VERCEL["Vercel (React + Vite Static SPA)"]
    VERCEL -->|"API HTTPS"| RENDER["Render (Express Application API)"]
    RENDER -->|"TLS Pooled SQL"| NEON[("Neon PostgreSQL")]
    RENDER -->|"Signed URLs"| STORAGE[("Object Storage (Audio)")]
    RENDER -->|"Adapter HTTPS"| INFERENCE["AI Inference Service (GPU/API Host)"]
    GDRIVE["Google Drive / Colab (Dev Artifacts Only)"] -.->|"Offline Benchmark & Packaging"| INFERENCE
```

---

## PART C — TRANSITION PLAN (`PROPOSED`)

1. **Step 1 — Safety & Truthfulness Cleanup (Phase 1):** Remove `"Verified"` / `"Physician Approved"` premature labels, fix `rx.duration` undefined bug in `fhirConverter.ts`, wire `dotenv` & `process.env.PORT` in `server.ts`, sanitize error responses, add backend route tests.
2. **Step 2 — Online Persistence & Legacy Retirement (Phase 2):** Introduce Neon PostgreSQL schema and Encounter/Patient CRUD APIs; retire `localStorage` encounter storage and `offlineLocalEngine.ts` (`LEGACY`) behind clear online error handling.
3. **Step 3 — Auth & RBAC (Phase 3):** Add user accounts, sessions/JWT, clinic tenancy, and 5-role RBAC middleware before exposing online multi-user endpoints.
4. **Step 4 — AI Adapter Abstraction & Model Benchmarking (Phases 4–5):** Wrap Gemini in `SOAPGeneratorAdapter`; benchmark ASR (`faster-whisper`, `IndicConformer`) and SOAP (`Qwen2.5-1.5B` QLoRA vs `Qwen3-4B-Instruct-2507`) in Colab/staging; validate Drive checkpoints.
5. **Step 5 — Grounding, Approval & Audit (Phases 6–9):** Add evidence span schema, faithfulness verification, explicit Doctor approval gate, immutable version hashing, editable billing (`"Verify before billing"`), approved-only FHIR export, and audit logs.
6. **Step 6 — Deployment (Phase 10):** Deploy Vercel + Render + Neon + Inference endpoint with environment separation and formal security/compliance review.
