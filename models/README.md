# MedScribeAI Model Registry (`models/`)

- **Render Free Tier Warning:** Render free web services provide **512 MB RAM** and no GPU. Transformer models (`faster-whisper-small`, `IndicConformer`, `XLM-R`, `mT5`, `Qwen3-4B`) **MUST NOT** be hosted inside the Render free Express container.
- **Separation of Concerns:**
  - Express (`server/**`) runs on Render and owns auth, RBAC, PostgreSQL writes, deterministic safety rules, deterministic evidence hard-gate, SHA-256 note versioning, approvals, FHIR export, and audit logging.
  - Stateless Python inference (`inference/**`) runs on a separate CPU/GPU host (Modal / HF Endpoints / RunPod / Colab dev) with **zero DB write credentials** and **zero PHI logging**.
- **Pipeline Flags:**
  - `ENABLE_LANG_ID=false` (optional, flag-guarded, non-blocking per `DEC-05`)
  - `ENABLE_TRANSCRIPT_POSTPROCESSING=false` (disabled by default)
  - `SOAP_PROVIDER=auto` (`gemini` cloud fallback on Express or `qwen` via `INFERENCE_BASE_URL`)
