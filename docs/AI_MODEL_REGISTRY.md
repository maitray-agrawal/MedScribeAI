# AI/ML Model Registry & Strategy (`docs/AI_MODEL_REGISTRY.md`)

> **Canonical Reference:** [PROJECT_BRAIN.md](../PROJECT_BRAIN.md) | **Change Register:** [CHANGES.md](../CHANGES.md)
> **Evidence Rule:** Never infer that a Colab notebook or owner statement equals a load-tested, deployable checkpoint. All external artifacts not present in this repository are classified `OWNER-REPORTED` and **`NOT INSPECTED`**.

---

## 1. Approved AI/ML Strategy (`PROPOSED`)

- **Pretrained open-weight models first; fine-tuning only when benchmark evaluation justifies it.** Do not train large models from scratch.
- **Replaceable Adapter Boundary:** Every pipeline stage (ASR, optional Language ID, Clinical IE, Concept Normalization, SOAP Generation, Faithfulness Verification) must implement a provider-independent interface so models can be swapped without rewriting application logic.
- **Manual Transcript Bypass:** When the clinician supplies manual text, ASR is bypassed completely.

### Readiness Label Definitions
1. `NOT INSPECTED` — Referenced externally; not present or verified in this repository.
2. `NOTEBOOK AVAILABLE` — `.ipynb` verified accessible.
3. `TRAINING LOG FOUND` — Training metrics/logs verified.
4. `CHECKPOINT PRESENT` — Weight files verified in storage.
5. `CHECKPOINT LOAD TEST PASSED` — Independently loaded and run on sample input.
6. `EVALUATED` — Benchmarked on agreed held-out/real test set.
7. `INTEGRATED` — Wired behind application inference adapter.
8. `PRODUCTION DEMO CANDIDATE` — Approved for live online demo after safety & latency gates.

---

## 2. Currently Active Models / Engines in Repository (`VERIFIED IMPLEMENTED`)

| Component | Location | Type | Status in Repo | Notes |
|---|---|---|---|---|
| **Gemini 3.6 Flash** | `server.ts` (`@google/genai`) | Cloud Multimodal LLM | `VERIFIED IMPLEMENTED` (requires `GEMINI_API_KEY`) | Handles both text SOAP generation and inline `audioBase64` transcription+SOAP. No automated integration test in repo. |
| **Offline Local Clinical Engine** | `src/utils/offlineLocalEngine.ts` | Deterministic JS keyword/regex trees | `VERIFIED IMPLEMENTED` / **`LEGACY`** | 4 hardcoded disease templates + fever fallback; English-only; slated for removal under online-only direction. |
| **Browser Web Speech API** | `src/components/TranscriptInput.tsx` | Browser STT (`SpeechRecognition`) | `VERIFIED IMPLEMENTED` | Hardcoded `lang = 'en-US'`; browser-dependent. |
| **Spanish Transcript Detector** | `src/utils/languageDetector.ts` | Regex/keyword heuristic | `VERIFIED IMPLEMENTED` | Used only to warn when `isOfflineMode` receives non-English text. |

---

## 3. Colab Notebook & Checkpoint Inventory (Google Drive — `OWNER-REPORTED`, Not in Repo)

**Verification Finding:** None of the 9 `.ipynb` notebooks or model weights exist in the checked-out repository (`C:\Users\agraw\OneDrive\Desktop\MedScribeAI-main\MedScribeAI-main`). All rows below require Developer A/B inspection in Google Drive/Colab.

| Notebook | Intended Task | Base Model | Checkpoint Path | Tokenizer / Processor | Label Map | Architecture | Training Status | Evaluation Status | License | Inference Readiness | Integration Readiness | Hardware Req. |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| `01_data_generation_and_tts.ipynb` | Synthetic data generation & TTS experiments | `UNKNOWN` | `UNKNOWN` | `UNKNOWN` | N/A | Data/TTS pipeline | `OWNER-REPORTED` | `NOT INSPECTED` | `UNKNOWN` | `NOT INSPECTED` | `NOT INSPECTED` | `UNKNOWN` (Colab GPU likely) |
| `02_asr_whisper_lora.ipynb` | Optional LoRA fine-tuned ASR fallback | Whisper (`OWNER-REPORTED`, size `UNKNOWN`) | `UNKNOWN` (Drive) | WhisperProcessor (`UNKNOWN`) | N/A | Encoder-Decoder + LoRA | `OWNER-REPORTED` | `NOT INSPECTED` | Whisper: MIT (adapter `UNKNOWN`) | `NOT INSPECTED` | `NOT INSPECTED` | Colab GPU (`UNKNOWN` VRAM) |
| `02a_asr_zero_shot.ipynb` | Zero-shot ASR baseline evaluation | Whisper / open ASR (`UNKNOWN`) | Pretrained (`UNKNOWN`) | `UNKNOWN` | N/A | Zero-shot ASR eval | N/A (Eval) | `NOT INSPECTED` | `UNKNOWN` | `NOT INSPECTED` | `NOT INSPECTED` | Colab GPU (`UNKNOWN`) |
| `03_language_id.ipynb` | Spoken language identification | XLS-R (`OWNER-REPORTED`) | `UNKNOWN` (Drive) | `UNKNOWN` | `UNKNOWN` (incl. Hinglish) | XLS-R audio classifier | `OWNER-REPORTED` | `OWNER-REPORTED`: 64.63% synthetic acc, **1/39 Hinglish** | `UNKNOWN` | `NOT INSPECTED` | **DO NOT MAKE MANDATORY** | `UNKNOWN` |
| `04_clinical_ie_multitask.ipynb` | Multi-task Clinical Information Extraction | XLM-R (`OWNER-REPORTED`) | `UNKNOWN` (Drive) | XLM-R tokenizer (`UNKNOWN`) | `UNKNOWN` | Encoder multi-task head | `OWNER-REPORTED` | `NOT INSPECTED` | `UNKNOWN` | `NOT INSPECTED` | `NOT INSPECTED` | `UNKNOWN` |
| `05_soap_qlora.ipynb` | Clinical SOAP note generation | `Qwen2.5-1.5B` QLoRA (`OWNER-REPORTED`) | `UNKNOWN` (Drive) | Qwen2.5 tokenizer (`UNKNOWN`) | N/A | Causal LM + QLoRA | `OWNER-REPORTED` | `NOT INSPECTED` | `UNKNOWN` (check Qwen2.5 license) | `NOT INSPECTED` | `NOT INSPECTED` | `UNKNOWN` |
| `06_faithfulness_verifier.ipynb` | Claim-level faithfulness verification | `UNKNOWN` | `UNKNOWN` (Drive) | `UNKNOWN` | `UNKNOWN` | `UNKNOWN` | `OWNER-REPORTED` | `NOT INSPECTED` | `UNKNOWN` | `NOT INSPECTED` | `NOT INSPECTED` | `UNKNOWN` |
| `07_transcript_postprocessor.ipynb` | ASR transcript cleanup / formatting | `UNKNOWN` | `UNKNOWN` (Drive) | `UNKNOWN` | N/A | `UNKNOWN` | `OWNER-REPORTED` | `NOT INSPECTED` | `UNKNOWN` | `NOT INSPECTED` | `NOT INSPECTED` | `UNKNOWN` |
| `08_concept_normalizer.ipynb` | Clinical concept normalization | `UNKNOWN` | `UNKNOWN` (Drive) | `UNKNOWN` | `UNKNOWN` | `UNKNOWN` | `OWNER-REPORTED` | `NOT INSPECTED` | `UNKNOWN` | `NOT INSPECTED` | `NOT INSPECTED` | `UNKNOWN` |

---

## 4. Target Benchmarking Plans (`PROPOSED`)

### 4.1 Speech-to-Text (ASR) Benchmark (`PROPOSED`)
- **Candidates:**
  - `faster-whisper` (`small` as practical CPU/low-VRAM baseline; `large-v3-turbo` as Colab benchmark).
  - AI4Bharat `IndicConformer` for Indian-language speech.
  - Optional fallback path (`02_asr_whisper_lora.ipynb`) **only if** pretrained baselines fail agreed quality thresholds.
- **Languages:** English, Hindi, Marathi, and Hindi-English code-switching (Hinglish).
- **Required Metrics:** WER, CER, medical terminology error rate, negation preservation error rate, latency (s/min audio), and RAM/VRAM footprint.
- **Selection Rule:** No candidate is declared selected until reproducible benchmark results are recorded here.

### 4.2 SOAP Generation Benchmark (`PROPOSED`)
- **Candidates:** Existing `Qwen2.5-1.5B` QLoRA checkpoint vs. pretrained `Qwen3-4B-Instruct-2507` on **identical clinical test cases** (with Gemini as reference baseline if useful).
- **Required Metrics:** JSON schema validity rate, SOAP completeness, unsupported clinical claims count, medication & dosage fidelity, negation preservation, missing-information handling, latency, and RAM/VRAM consumption.
- **Selection Rule:** Do not assume Qwen3 is superior solely because it is newer or larger.

### 4.3 Specific Model Clarifications
- **XLS-R Language ID:** Previously reviewed synthetic evaluation (`OWNER-REPORTED`) reported 64.63% accuracy overall and only **1 correct Hinglish prediction out of 39**. Must NOT be a mandatory pipeline routing dependency unless real-audio evaluation justifies it.
- **Qwen3-TTS:** Text-to-Speech model, NOT Speech-to-Text. Out of scope for the core clinical documentation pipeline; may be evaluated later for optional accessibility read-aloud.
