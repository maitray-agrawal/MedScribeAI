"""Stateless FastAPI inference microservice for MedScribeAI.

Architecture invariants:
- Holds NO database credentials or DB client drivers and writes NO records.
- Express Application API is the sole DB writer.
- Never logs PHI, transcripts, audio, or credentials.
- Language ID is optional, flag-guarded, and non-blocking (DEC-05).
- Transcript postprocessing is disabled by default.
"""

from __future__ import annotations

import os
import time
import tracemalloc
from typing import Any, Dict, List, Optional

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

from inference.pipeline import (
    extract_clinical_entities,
    measure_memory_mb,
    normalize_candidates,
    verify_soap_faithfulness,
)

tracemalloc.start()

ENABLE_LANG_ID = os.getenv("ENABLE_LANG_ID", "false").lower() == "true"
ENABLE_TRANSCRIPT_POSTPROCESSING = (
    os.getenv("ENABLE_TRANSCRIPT_POSTPROCESSING", "false").lower() == "true"
)
INFERENCE_API_KEY = os.getenv("INFERENCE_API_KEY", "").strip()

app = FastAPI(title="MedScribeAI Inference Service", version="1.0.0")


def verify_bearer(authorization: Optional[str] = Header(default=None)) -> None:
    if not INFERENCE_API_KEY:
        return
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="Missing bearer token")
    token = authorization[7:].strip()
    if token != INFERENCE_API_KEY:
        raise HTTPException(status_code=401, detail="Invalid bearer token")


class ASRRequest(BaseModel):
    audio_base64: Optional[str] = None
    audio_url: Optional[str] = None
    mime_type: str = "audio/webm"
    language_hint: Optional[str] = None


class LangIdRequest(BaseModel):
    text: Optional[str] = None
    audio_base64: Optional[str] = None


class PostprocessRequest(BaseModel):
    raw_text: str
    language_code: Optional[str] = None


class IERequest(BaseModel):
    transcript_text: str
    language_code: Optional[str] = None


class NormalizeRequest(BaseModel):
    entities: List[Dict[str, Any]] = Field(default_factory=list)


class SOAPRequest(BaseModel):
    patient_context: Dict[str, Any] = Field(default_factory=dict)
    transcript_text: str
    extracted_entities: List[Dict[str, Any]] = Field(default_factory=list)
    concept_candidates: List[Dict[str, Any]] = Field(default_factory=list)


class VerifyRequest(BaseModel):
    transcript_text: str
    soap_note: Dict[str, Any]


@app.get("/health")
def health() -> Dict[str, Any]:
    return {
        "status": "ok",
        "service": "medscribe-inference",
        "db_write_capable": False,
        "langid_enabled": ENABLE_LANG_ID,
        "postprocessing_enabled": ENABLE_TRANSCRIPT_POSTPROCESSING,
    }


@app.get("/metrics")
def metrics() -> Dict[str, Any]:
    return {
        "memory": measure_memory_mb(),
        "flags": {
            "enable_lang_id": ENABLE_LANG_ID,
            "enable_transcript_postprocessing": ENABLE_TRANSCRIPT_POSTPROCESSING,
        },
    }


@app.post("/v1/asr", dependencies=[Depends(verify_bearer)])
def run_asr(req: ASRRequest) -> Dict[str, Any]:
    t0 = time.perf_counter()
    if not req.audio_base64 and not req.audio_url:
        raise HTTPException(status_code=400, detail="audio_base64 or audio_url required")
    # Transformer ASR weights require GPU/high-RAM runtime; return 503 if not loaded
    raise HTTPException(
        status_code=503,
        detail="ASR model checkpoint is not loaded in lightweight inference runtime",
        headers={"X-Latency-Ms": str(int((time.perf_counter() - t0) * 1000))},
    )


@app.post("/v1/langid", dependencies=[Depends(verify_bearer)])
def run_langid(req: LangIdRequest) -> Dict[str, Any]:
    t0 = time.perf_counter()
    if not ENABLE_LANG_ID:
        return {
            "language_code": None,
            "confidence": 0.0,
            "model_id": "langid-disabled",
            "non_blocking": True,
            "latency_ms": int((time.perf_counter() - t0) * 1000),
        }
    return {
        "language_code": None,
        "confidence": 0.0,
        "model_id": "langid-nonblocking-noop",
        "non_blocking": True,
        "latency_ms": int((time.perf_counter() - t0) * 1000),
    }


@app.post("/v1/postprocess", dependencies=[Depends(verify_bearer)])
def run_postprocess(req: PostprocessRequest) -> Dict[str, Any]:
    t0 = time.perf_counter()
    return {
        "postprocessed_text": req.raw_text,
        "applied": ENABLE_TRANSCRIPT_POSTPROCESSING,
        "model_id": "postprocessor-disabled-by-default" if not ENABLE_TRANSCRIPT_POSTPROCESSING else "postprocessor-passthrough",
        "latency_ms": int((time.perf_counter() - t0) * 1000),
    }


@app.post("/v1/ie", dependencies=[Depends(verify_bearer)])
def run_ie(req: IERequest) -> Dict[str, Any]:
    t0 = time.perf_counter()
    entities = extract_clinical_entities(req.transcript_text)
    return {
        "entities": entities,
        "model_id": "deterministic-lexical-ie-v1",
        "latency_ms": int((time.perf_counter() - t0) * 1000),
        "memory": measure_memory_mb(),
    }


@app.post("/v1/normalize", dependencies=[Depends(verify_bearer)])
def run_normalize(req: NormalizeRequest) -> Dict[str, Any]:
    t0 = time.perf_counter()
    candidates = normalize_candidates(req.entities)
    return {
        "candidates": candidates,
        "model_id": "candidate-normalizer-v1",
        "latency_ms": int((time.perf_counter() - t0) * 1000),
    }


@app.post("/v1/soap", dependencies=[Depends(verify_bearer)])
def run_soap(req: SOAPRequest) -> Dict[str, Any]:
    raise HTTPException(
        status_code=503,
        detail="Open-weight Qwen SOAP model requires GPU inference host; use Express Gemini adapter or configure GPU worker",
    )


@app.post("/v1/verify", dependencies=[Depends(verify_bearer)])
def run_verify(req: VerifyRequest) -> Dict[str, Any]:
    return verify_soap_faithfulness(req.transcript_text, req.soap_note)
