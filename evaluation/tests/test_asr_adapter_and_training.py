"""Offline unit tests for Workstream A (ASRAdapter, detectors, comparison, Whisper fine-tuning)."""

from __future__ import annotations

import json
import sys
from pathlib import Path

EVAL_DIR = Path(__file__).resolve().parents[1]
WORKTREE_ROOT = EVAL_DIR.parent
if str(EVAL_DIR) not in sys.path:
    sys.path.insert(0, str(EVAL_DIR))

import asr_adapter as adapter_mod  # noqa: E402
import asr_comparison as cmp_mod  # noqa: E402
from training import whisper_finetuning as wf  # noqa: E402


def test_quality_detector_flags_without_modifying_raw_transcript() -> None:
    det = adapter_mod.TranscriptQualityDetector(adapter_mod.QualityDetectionConfig(max_rtf=2.0))

    # 1. Sinhala script contamination + repetition loop + high RTF
    sinhala_raw = "මූ්ාවකධු ූ ූ ූ ූ ූ ූ ූ ූ ූ ූ"
    check1 = det.inspect(sinhala_raw, expected_language="mr", audio_duration_seconds=5.0, processing_time_ms=25000.0)
    assert check1["manual_review_required"] is True
    assert check1["flags"]["unexpected_script"] is True
    assert check1["flags"]["repetition_loop"] is True
    assert check1["flags"]["long_inference"] is True
    assert any("unexpected unicode script" in w.lower() or "sinhala" in w.lower() for w in check1["warnings"])
    assert any("repetition" in w.lower() for w in check1["warnings"])
    assert any("latency" in w or "rtf" in w for w in check1["warnings"])

    # 2. Empty/short output
    check2 = det.inspect("  ", expected_language="en")
    assert check2["manual_review_required"] is True
    assert any("empty" in w for w in check2["warnings"])

    # 3. Missing expected dosage span + Arabic char injection in Hindi
    check3 = det.inspect(
        "मریस को दवा दें",
        expected_language="hi",
        expected_dosage_spans=("250mg",),
    )
    assert check3["manual_review_required"] is True
    assert any("arabic" in w.lower() or "unexpected_script" in w for w in check3["warnings"])
    assert any("dosage" in w for w in check3["warnings"])

    # 4. Script mismatch on Romanized hi-en
    check4 = det.inspect("चेस्ट पेन बिल्कुल नहीं है", expected_language="hi-en", expected_script="latin")
    assert check4["flags"]["language_or_script_mismatch"] is True
    assert check4["raw_transcript_preserved"] == "चेस्ट पेन बिल्कुल नहीं है"


def test_faster_whisper_adapter_preserves_raw_and_never_fabricates_confidence() -> None:
    def _fake_transcribe(audio_input: object, options: adapter_mod.ASRTranscribeOptions) -> dict[str, object]:
        # Intentionally omit confidence -> adapter MUST return None, never a made-up float
        return {
            "raw_transcript": "Increase Amlodipine from 5mg to 10 mg.",
            "language": "en",
            "segments": [{"start": 0.0, "end": 2.4, "text": "Increase Amlodipine from 5mg to 10 mg."}],
            "confidence": None,
        }

    fw = adapter_mod.FasterWhisperASRAdapter(
        model_id="Systran/faster-whisper-small",
        model_revision="536b0662742c02347bc0e980a01041f333bce120",
        transcriber_fn=_fake_transcribe,
    )
    res = fw.transcribe("dummy.wav", {"language": "en"})
    assert res.raw_transcript == "Increase Amlodipine from 5mg to 10 mg."
    assert res.normalized_transcript == "increase amlodipine from 5 mg to 10 mg"
    assert res.confidence is None
    assert res.model_revision == "536b0662742c02347bc0e980a01041f333bce120"


def test_whisper_finetuning_split_hygiene_and_dry_run(tmp_path: Path) -> None:
    sample_audio = tmp_path / "spk1.wav"
    sample_audio.write_bytes(b"RIFFdemo")
    sha = wf.sha256_file(sample_audio)

    train_recs = [
        {
            "sample_id": "v2_tr_001",
            "audio_path": str(sample_audio),
            "raw_text": "Patient reports intermittent ankle swelling for four days.",
            "normalized_text": "patient reports intermittent ankle swelling for 4 days",
            "language": "en",
            "script": "latin",
            "speaker_id": "spk_tr_01",
            "consultation_id": "cons_tr_01",
            "template_id": "tpl_tr_01",
            "tts_voice_id": "en-IN-NeerjaNeural",
            "split": "train",
            "sample_rate": 16000,
            "audio_sha256": sha,
        }
    ]
    dev_recs = [
        {
            "sample_id": "v2_dv_001",
            "audio_path": str(sample_audio),
            "raw_text": "Take Azithromycin 500mg once daily for three days.",
            "normalized_text": "take azithromycin 500 mg once daily for 3 days",
            "language": "en",
            "script": "latin",
            "speaker_id": "spk_dv_01",
            "consultation_id": "cons_dv_01",
            "template_id": "tpl_dv_01",
            "tts_voice_id": "en-GB-RyanNeural",
            "split": "dev",
            "sample_rate": 16000,
            "audio_sha256": sha + "_dev",
        }
    ]

    val = wf.validate_training_splits(train_recs, dev_recs)
    assert val.is_valid is True

    # Catch frozen A4.2 held-out leakage immediately
    leaked_dev = [dict(dev_recs[0], raw_text="No fever recorded at triage; temperature is 36.8 C.")]
    val_bad = wf.validate_training_splits(train_recs, leaked_dev)
    assert val_bad.is_valid is False
    assert val_bad.frozen_overlap_violations

    cfg = wf.build_experiment_variants(base_output_root=str(tmp_path / "artifacts"))["balanced_multilingual_lora"]
    dry = wf.run_pilot_or_train(cfg, train_recs, dev_recs, pilot_only=True, dry_run=True)
    assert dry["status"] == "DRY_RUN_VERIFIED"
    assert (Path(dry["artifact_dir"]) / "model_metadata.json").exists()


def test_asr_comparison_blocks_unauthenticated_or_missing_gpu_honestly(tmp_path: Path) -> None:
    report = cmp_mod.run_comparison(
        a4_2_snapshot_path=WORKTREE_ROOT / "evaluation" / "fixtures" / "a4_2_predictions_snapshot.jsonl",
    )
    by_id = {c["model_id"]: c for c in report["candidates"]}
    assert by_id["Systran/faster-whisper-small"]["status"] == "EVALUATED"
    # Without live GPU / HF_TOKEN / local audio, blocked candidates never fabricate scores
    assert by_id["ai4bharat/indic-conformer-600m-multilingual"]["status"] in ("BLOCKED", "NOT_EVALUATED")
    assert by_id["ai4bharat/indic-conformer-600m-multilingual"]["overall_pooled"] is None
    exported = cmp_mod.export_comparison_reports(report, out_dir=tmp_path)
    assert Path(exported["json"]).exists() and Path(exported["csv"]).exists()
