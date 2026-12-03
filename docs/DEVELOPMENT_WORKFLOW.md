# Development Workflow & Collaboration Guide (`docs/DEVELOPMENT_WORKFLOW.md`)

> **Canonical Reference:** [PROJECT_BRAIN.md](../PROJECT_BRAIN.md) | **Change Register:** [CHANGES.md](../CHANGES.md)
> **Legacy Constraints Reference:** [rules.md](../rules.md), [system-instructions.md](../system-instructions.md)

---

## 1. Two-Developer Ownership Split

| Area | Developer A | Developer B |
|---|---|---|
| **Phase 0 (Current)** | Project Brain (`PROJECT_BRAIN.md`, `CHANGES.md`, `docs/*`) & repo audit | Review & verify Project Brain against repo + inspect Drive model artifacts |
| **Post-Handoff Domain** | **Frontend & UX:** React components, design system, Patient/Doctor/Admin dashboards, transcript/audio capture UI, SOAP editor, evidence span visualization, approval UI, frontend tests, Vercel deployment | **Backend & AI Systems:** Modular Express API, Neon PostgreSQL schema & migrations, Auth & RBAC, AI adapter layer, ASR/IE/SOAP/Verifier integration, note versioning & SHA-256 hashing, audit logs, backend tests, Render & inference deployment |
| **Shared** | Architecture Decision Records (ADRs), `src/types.ts` & API contract changes, end-to-end integration tests, clinical safety sign-off, production release |

---

## 2. Branching, PR & File-Lock Rules

1. **Never edit the same files simultaneously.** Coordinate before touching shared boundaries (`src/types.ts`, `package.json`, `.github/workflows/ci.yml`).
2. **Feature Branches & Pull Requests:** After the Project Brain is on `main`, all product implementation happens on scoped feature branches (`feat/...`, `fix/...`, `docs/...`, `refactor/...`) merged via reviewed PRs.
3. **Conventional Commits ([rules.md](../rules.md)):**
   - `feat:`, `fix:`, `docs:`, `refactor:`, `style:`, `test:`, `chore:`
4. **Schema Safeguard:** Any change to `src/types.ts` or API request/response contracts requires agreement from both developers and an update to [docs/API_CONTRACTS.md](API_CONTRACTS.md) / [docs/DATA_MODEL.md](DATA_MODEL.md).
5. **Dependency Safeguard:** Do not add/upgrade npm packages without updating [dependency-lockbase.md](../dependency-lockbase.md) and agreeing on bundle/security impact.

---

## 3. Local Development & Verification Commands (`VERIFIED BY TEST`)

1. **Install dependencies:** `npm install`
2. **Configure `.env`:** Copy `.env.example` -> `.env` and set `GEMINI_API_KEY`. *(Note: `server.ts` currently does not call `dotenv.config()` and hardcodes `PORT = 3000`; export env vars in shell or fix in Phase 1.)*
3. **Run dev server:** `npm run dev` (`tsx server.ts`, serves Express + Vite at `http://localhost:3000`)
4. **Type-check:** `npm run lint` (`tsc --noEmit`)
5. **Run tests:** `npm test` (`vitest run` using `happy-dom`)
6. **Production build:** `npm run build` (outputs `dist/` client bundle + `dist/server.cjs`)
7. **Run production server:** Set `NODE_ENV=production`, then `npm start` (`node dist/server.cjs`)

---

## 4. Session Lifecycle Rules

Every development session (human or AI-assisted) should:
1. Read `PROJECT_BRAIN.md` and `CHANGES.md` first for current architecture and open tasks.
2. Update `CHANGES.md` status and Change History whenever a tracked transition moves forward.
3. Append a dated summary at the bottom of `memory.md` (append-only; **never edit past entries**).
4. Never commit `.env`, API keys, patient PHI, audio recordings, datasets, or model weights.
