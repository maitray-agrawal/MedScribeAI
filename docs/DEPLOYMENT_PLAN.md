# Deployment Plan (`docs/DEPLOYMENT_PLAN.md`)

> **Canonical Reference:** [PROJECT_BRAIN.md](../PROJECT_BRAIN.md) | **Change Register:** [CHANGES.md](../CHANGES.md)

---

## 1. Current Deployment State (`VERIFIED IMPLEMENTED`)

- **No production deployment configuration exists in this repository.** There are no `vercel.json`, `render.yaml`, `Dockerfile`, or database migration scripts.
- **Current Execution:** Single Node.js server ([server.ts](../server.ts)) built via `npm run build` (`vite build` + `esbuild server.ts`) and started via `npm start` (`node dist/server.cjs`).
- **Observed Runtime Caveats (`VERIFIED IMPLEMENTED`):**
  1. `server.ts` hardcodes `const PORT = 3000;` — cloud PaaS hosts like Render inject `process.env.PORT` dynamically, so `server.ts` **must** read `process.env.PORT || 3000` before PaaS deployment.
  2. `server.ts` only serves `dist/` static assets when `process.env.NODE_ENV === 'production'`; otherwise it initializes Vite dev server middleware.
  3. `dotenv` is in `package.json` but not imported in `server.ts`.

---

## 2. Proposed Target Topology (`PROPOSED` — Online-Only)

| Layer | Target Platform (`PROPOSED`) | Responsibility | Current Status |
|---|---|---|---|
| **Frontend SPA** | **Vercel** | Serves Vite-built React/TypeScript static assets (`dist/`); routes `/api/*` or calls Render API origin over HTTPS | `PROPOSED` |
| **Application API** | **Render** | Runs modular Express backend; handles Auth, RBAC, patient/encounter CRUD, safety engine, versioning, audit logs, FHIR export, and AI adapter orchestration | `PROPOSED` |
| **Primary Database** | **Neon PostgreSQL** | Serverless managed PostgreSQL storing clinical records, immutable versions, evidence spans, and audit logs | `PROPOSED` |
| **Audio / File Storage** | Dedicated Object Storage (S3 / R2 / GCS — `UNKNOWN` pending ADR-03) | Stores uploaded/recorded audio securely via presigned URLs | `PROPOSED` |
| **AI Inference Service** | Separately selected inference host (or managed API fallback) | Serves open-weight ASR (`faster-whisper` / `IndicConformer`), IE (`XLM-R`), and SOAP (`Qwen3-4B` / `Qwen2.5-1.5B`) behind authenticated HTTP adapter | `PROPOSED` |
| **Model Artifact Storage** | **Google Drive (Dev/Colab only)** -> Hosted artifact store for prod (`UNKNOWN` pending ADR-02) | Google Drive is used for Colab training/checkpoint storage during development, NOT live production serving | `OWNER-REPORTED` / `PROPOSED` |

---

## 3. Environment & Secret Separation (`PROPOSED`)

| Environment | Frontend (`Vercel`) | Backend (`Render`) | Database (`Neon`) |
|---|---|---|---|
| **Local Dev** | Vite dev (`localhost:3000`) | `tsx server.ts` | Neon dev branch or local Postgres |
| **Staging** | Vercel Preview URL | Render Staging Service | Neon `staging` branch |
| **Production** | Vercel Prod Domain | Render Prod Service | Neon `main` branch (TLS required) |

**Required Environment Variables (`PROPOSED`):**
- Current: `GEMINI_API_KEY`, `APP_URL`, `PORT`, `NODE_ENV`.
- Target additions: `DATABASE_URL` (Neon pooled TLS), `FRONTEND_ORIGIN` (CORS allowlist), `AUTH_SECRET` / OIDC config, `STORAGE_BUCKET` + credentials, `INFERENCE_BASE_URL` + `INFERENCE_API_KEY`.
- **Rule:** Never commit `.env` or secret values; update `.env.example` whenever a variable is added.

---

## 4. Pre-Production Release Checklist (`PROPOSED`)

- [ ] `server.ts` reads `process.env.PORT` and validates required env vars on startup.
- [ ] CORS restricted strictly to verified Vercel frontend origin(s).
- [ ] Neon PostgreSQL migrations automated and verified on staging branch.
- [ ] Authentication, RBAC, and audit logging enabled on all clinical routes.
- [ ] Offline fallback (`offlineLocalEngine.ts`) and `localStorage` PHI removed.
- [ ] Explicit Doctor approval gate verified end-to-end; premature `"Verified"` badge removed.
- [ ] Health (`/api/v1/health`) and readiness (`/api/v1/ready`) checks passing on Render.
- [ ] Formal security and regulatory readiness review completed before any real PHI is permitted.
