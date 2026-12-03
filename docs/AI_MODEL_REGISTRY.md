# AI/ML Model Registry & Strategy (`docs/AI_MODEL_REGISTRY.md`)

> **Canonical Reference:** [PROJECT_BRAIN.md](../PROJECT_BRAIN.md) | **Change Register:** [CHANGES.md](../CHANGES.md) | **Experiment Log:** [EXPERIMENT_REGISTRY.md](../evaluation/EXPERIMENT_REGISTRY.md)
> **Evidence Rule:** Never infer that a Colab notebook or synthetic accuracy equals a production-ready checkpoint. Unexecuted or hardware-blocked models are explicitly marked `BLOCKED` or `NOT_EVALUATED`.

---

## 1. Approved AI/ML Strategy

- **Pretrained open-weight models first; fine-tuning only when benchmark evaluation justifies it.**
- **Replaceable Adapter Boundary:** Every pipeline stage (`ASRAdapter`, `ClinicalIEAdapter`, `FaithfulnessVerifierAdapter`, `SOAPGeneratorAdapter`) sits behind a provider-independent interface (`evaluation/` + `src/server/adapters/aiAdapters.ts`).
- **Manual Transcript Bypass & Quality Gate:** Manual text bypasses ASR; spoken/mixed transcripts run through deterministic script/dosage/repeat anomaly detection (`TranscriptQualityDetector`) before downstream SOAP drafting.

---

## 2. Active & Adapter-Ready Components Across Branches

| Component | Branch / Location | Type | Readiness | Notes |
|---|---|---|---|---|
| **Gemini Cloud SOAP Generator** | `server.ts` (`@google/genai`), `src/server/adapters/aiAdapters.ts` | Cloud Multimodal LLM | `VERIFIED IMPLEMENTED` (requires `GEMINI_API_KEY`) | Prompt-injection isolated; offline fallback permanently removed in Ticket A1 (`offlineLocalEngine.ts` deleted). |
| **Browser Web Speech API** | `src/components/TranscriptInput.tsx` | Browser STT (`SpeechRecognition`) | `VERIFIED IMPLEMENTED` | Optional live browser dictation fallback; audio upload supports `/api/v1/encounters/:id/transcribe`. |
| **FasterWhisperASRAdapter & TranscriptQualityDetector** | `work/asr-model-research` (`evaluation/asr_adapter.py`) | Python ASR Adapter & Risk Gate | `VERIFIED BY TEST` (`21/21 pytest`) | Supports `int8`/CUDA execution, latency/RSS tracking, foreign-script & repetition checks. |
| **ClinicalIEAdapter, FaithfulnessVerifierAdapter & SOAPGeneratorAdapter** | `work/clinical-ie-verifier` (`evaluation/nlp/*.py`) | Python Clinical NLP Pipeline | `VERIFIED BY TEST` (`21/21 pytest`, `20/20 safety suite`) | Deterministic 3-way verifier (`SUPPORTED` / `CONTRADICTED` / `NOT_ESTABLISHED`); `missing evidence != contradiction`. |

---

## 3. Colab Drive Checkpoints & Notebooks (Live Inspection Results)

| Artifact / Notebook | Task | Base Model | Inspected Hardware / Findings | Readiness Status |
|---|---|---|---|---|
| `notebooks/02a_asr_benchmark.ipynb` (`MedScribeAI_Evaluation/`) | Zero-shot ASR benchmark (64 held-out WAVs) | `Systran/faster-whisper-small` (`536b0662...`, `int8`) | Colab CPU: Strict WER `0.6651`, Norm WER `0.5551`, Script WER `0.4555`, Dosage+Unit `15/26` (57.7%), Vital `10/25` (40%), RTF `3.7507`. | `EVALUATED` (Baseline) |
| `vaidhya_asr/whisper_ct2_int8/` (`A4.4`) | LoRA `r=32` Whisper-small CTranslate2 `int8` (`248 MB`) | `openai/whisper-small` | Colab CPU (64 held-out WAVs, Peak RSS `4.11 GB`): Norm WER `0.4314`, Script WER `0.3183`, Dosage+Unit `22/26` (84.6%), **Vital regressed `5/25` (20%, `36.8 C -> 368 c`)**, `250mg -> 2500 मिली ग्राम` (`hi_008`), RTF `2.2391`. | `EVALUATED` (**Do Not Promote Unconditionally**) |
| `ai4bharat/indic-conformer-600m-multilingual`, `faster-whisper-medium`, `large-v3-turbo` | ASR scaling & Indic conformer benchmark | IndicConformer / Whisper | **`BLOCKED`** — `401 Client Error: Gated Repo` (`HF_TOKEN` unset) and Colab runtime `CUDA: False`. | `BLOCKED` (`CUDA` / `HF_TOKEN`) |
| `medscribe/models/lid_xlsr_free/` (`03_language_id.ipynb`) | Spoken language ID | `Wav2Vec2ForSequenceClassification` | Synthetic test acc `0.6463`, **`hi_en` `1/39`** (`33/39` -> `hi`). | `REJECTED AS MANDATORY GATE` |
| `medscribe/models/clinical_ie_free/best.pt` (`04_clinical_ie_multitask.ipynb`) | Multi-task NER + Assertion (`1.11 GB`) | `xlm-roberta-base` | Colab CPU load `26.90s`, Peak RSS `5604.1 MB`, `1.53s` / 9 OOD probes: **fails OOD quality gate** due to synthetic overfitting (`"breakfast"`/`"dinner"` -> `SYMPTOM`, `"heart rate"` -> `SYMPTOM absent`, `"childhood asthma"` -> `present`). | `CHECKPOINT LOAD TEST PASSED` (**OOD Quality Gate Failed**) |
| `medscribe/models/postproc_mt5_free/final/` (`07_transcript_postprocessor.ipynb`) | Transcript cleanup (`1.20 GB`) | `mt5-small` | `eval_loss=1.24e-07` on identical synthetic templates (overfit risk). | `CHECKPOINT PRESENT` (`NOT_EVALUATED` OOD) |
| `medscribe/models/concept_normalizer_free/final/` (`08_concept_normalizer.ipynb`) | Concept normalization (`471 MB`) | `BertModel` (`h=384`) | `recall@1=0.85`; observed wrong mapping `"chakkar" -> ("symptom: diarrhea", 0.28)`. | `CHECKPOINT PRESENT` (`NOT_EVALUATED` OOD) |
| `medscribe/notebooks/05_soap_qlora.ipynb` & `06_faithfulness_verifier.ipynb` | SOAP QLoRA / 3-way Verifier | `Qwen2.5-1.5B` / `Qwen3-4B` | Drive `05` errored on CPU (`NameError`); Drive `06` unexecuted 2-way skeleton. Rebuilt reproducible training/eval notebooks `03`–`06` on `work/asr-model-research` and `work/clinical-ie-verifier`. | `BLOCKED` (`CUDA` GPU required for training) |
