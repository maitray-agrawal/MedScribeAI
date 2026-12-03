# Architecture Decisions & Open Questions (`docs/DECISIONS_AND_OPEN_QUESTIONS.md`)

> **Canonical Reference:** [PROJECT_BRAIN.md](../PROJECT_BRAIN.md) | **Change Register:** [CHANGES.md](../CHANGES.md)

---

## 1. Recorded Decisions (Approved or Historical)

| ID | Decision | Status | Rationale & Scope |
|---|---|---|---|
| **DEC-01** | **Online-Only Product Direction** | **APPROVED** (Owner Direction) | Offline-first, Tauri desktop, local SQLite primary DB, and browser-native offline AI fallback are retired to `LEGACY`. Target product is an online-only web platform. |
| **DEC-02** | **Pretrained Open-Weight Models First** | **APPROVED** (Owner Direction) | Prioritize pretrained open-weight models (`faster-whisper`, `IndicConformer`, `Qwen3-4B-Instruct-2507`) and benchmark fairly before any fine-tuning. Do not train large models from scratch. |
| **DEC-03** | **Preserve React + TS + Vite Frontend** | **APPROVED / `PROPOSED`** | Existing React 19 + TS + Vite 6 + Tailwind v4 frontend is modular and tested (46/46 passing); no justification to rewrite. |
| **DEC-04** | **Preserve Express as Application API** | **`PROPOSED`** | Keep Express (`server.ts` refactored into modules) for business logic, auth, RBAC, DB, and versioning; isolate Python AI inference behind an adapter HTTP boundary only if model runtimes require Python. |
| **DEC-05** | **XLS-R LangID Non-Mandatory** | **APPROVED** | Due to reported synthetic Hinglish failure (1/39 correct, 64.63% overall), XLS-R must not block or route the core pipeline without real-audio re-evaluation. |
| **DEC-06** | **Qwen3-TTS Excluded from Core Pipeline** | **APPROVED** | Qwen3-TTS is text-to-speech, not ASR; deferred as an optional accessibility feature only. |
| **DEC-07** | **Vitest `happy-dom` Test Environment** | **`VERIFIED IMPLEMENTED`** | Historical fix (2026-07-31) avoiding `jsdom`/`undici` worker crash in CI (`vite.config.ts`). |

---

## 2. Open Technical & Product Decisions (`UNKNOWN` — Requires Dev A + Dev B Alignment)

| ID | Open Question | Options / Candidates | Impact | Decision Owner |
|---|---|---|---|---|
| **ADR-01** | **Neon PostgreSQL Driver / ORM Choice** | Raw `pg` / `postgres.js` + SQL migrations vs. Drizzle ORM vs. Prisma | Blocks Phase 2 schema implementation and type generation | Developer B (Review: Dev A) |
| **ADR-02** | **AI Inference Hosting & FastAPI Boundary** | (a) Hosted API/serverless GPU (HF Endpoints / Modal / RunPod) behind FastAPI vs. (b) Managed LLM APIs only for MVP | Blocks Phases 4–5 & deployment cost planning; Google Drive is dev-only | Shared (Lead: Dev B) |
| **ADR-03** | **Audio / File Object Storage Provider** | Cloudflare R2 vs. AWS S3 vs. Google Cloud Storage | Blocks Phase 2/4 audio upload & retention policy | Developer B |
| **ADR-04** | **Authentication Provider** | Custom JWT/session in Express + Neon vs. Auth.js / Clerk / Supabase Auth | Blocks Phase 3 RBAC & frontend login flow | Shared (Lead: Dev B) |
| **ADR-05** | **Drive Notebook & Checkpoint Verification** | Inspect Google Drive folders for notebooks `01`–`08`, verify checkpoints, tokenizers, label maps, licenses, and load tests | Blocks Phases 4–6 model selection | Shared (Lead: Dev B) |
| **ADR-06** | **Exact RBAC PHI Visibility Rules** | Can `Clinic Admin` read raw clinical notes or only audit/metadata? Does `Super Admin` have zero PHI access or audited break-glass? Can `Receptionist` upload consultation audio? | Blocks Phase 3 RBAC policy matrix | Shared (Product/Safety) |
| **ADR-07** | **Brand Name & Pricing Alignment** | Unify UI name (`MedScribeAI` vs. `MedScribe Lite`) and pricing currency (`₹0/₹199/₹499` in `LandingPage.tsx` vs. `$0/$19/$49` in legacy `prd.md`, or remove public pricing during pilot) | Blocks Phase 1/8 UI copy cleanup | Developer A + Owner |
| **ADR-08** | **When to Remove Legacy Offline Code** | Remove `offlineLocalEngine.ts` and `localStorage` encounter storage immediately in Phase 2 vs. feature-flag deprecation during Phase 1 | Prevents confusion for Developer B and avoids maintaining dead code | Shared |
| **ADR-09** | **Language Scope Alignment** | Confirm priority clinical languages (`EN`, `HI`, `MR`, `Hinglish` for ASR/NLP vs. existing `ES` UI/scenario support) | Aligns UI i18n (`en`/`es`/`hi`/`mr`) with backend NLP evaluation | Shared |
| **ADR-10** | **Formal Compliance Roadmap** | Determine target jurisdiction (India DPDP/ABDM vs. US HIPAA vs. EU GDPR) and required BAAs before handling any non-synthetic PHI | Blocks production clinic onboarding | Owner + Shared |

---

## 3. How to Close an Open Decision

1. Discuss between Developer A and Developer B (and Owner where product/compliance scope is affected).
2. Move the resolved item from Section 2 to Section 1 with date, rationale, and selected option.
3. Update `PROJECT_BRAIN.md`, `CHANGES.md`, and the relevant `docs/*.md` file in the same PR.
