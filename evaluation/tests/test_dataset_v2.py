"""Tests for the v2 multilingual clinical dataset builder and NER v1 schema."""

import json
import sys
from pathlib import Path

import pytest

EVAL_DIR = Path(__file__).resolve().parent.parent
if str(EVAL_DIR) not in sys.path:
    sys.path.insert(0, str(EVAL_DIR))

import dataset_v2 as ds2  # noqa: E402
import synthetic_asr_dataset as a4_ds  # noqa: E402


SCHEMA_PATH = EVAL_DIR / "annotations" / "medscribe.clinical_ner.v1.schema.json"


def test_build_dataset_v2_6000_clean_and_zero_a4_overlap():
    splits = ds2.build_dataset_v2(target_size=ds2.DEFAULT_TARGET_SIZE, seed=ds2.DEFAULT_SEED)
    assert sum(len(rows) for rows in splits.values()) == 6000
    assert set(splits.keys()) == {"train", "dev", "test"}

    report = ds2.verify_v2_leakage_and_partitions(splits)
    assert report.is_clean, (
        f"Cross-split: {report.cross_split_violations}; "
        f"A4 leakage: {report.frozen_a4_leakage_violations}; "
        f"Offsets: {report.span_offset_errors}; Dup hashes: {report.duplicate_reference_hashes}"
    )
    assert report.total_count == 6000
    assert set(report.language_counts.keys()) == {"en", "hi", "mr", "hi-en"}
    assert "mr-en-mixed" in report.script_variant_counts
    assert "mr-devanagari" in report.script_variant_counts
    assert "hi-en-romanized" in report.script_variant_counts
    assert "hi-en-mixed" in report.script_variant_counts


def test_ner_v1_provenance_and_offsets_strictly_honest():
    splits = ds2.build_dataset_v2(target_size=120, seed=42)
    sample_row = splits["train"][0]
    ner_rec = ds2.build_ner_v1_record(sample_row)

    assert ner_rec["schema_version"] == "medscribe.clinical_ner.v1"
    assert ner_rec["validation_provenance"] == "synthetic_template"
    assert ner_rec["adjudication"]["status"] == "synthetic_only"
    assert ner_rec["iaa"]["iaa_computed"] is False

    for sp in ner_rec["annotator_submissions"][0]["spans"]:
        assert ner_rec["reference_text"][sp["start_char"] : sp["end_char"]] == sp["text"]

    try:
        import jsonschema
    except ImportError:
        pytest.skip("jsonschema not installed in local env")

    schema = json.loads(SCHEMA_PATH.read_text(encoding="utf-8"))
    jsonschema.validate(instance=ner_rec, schema=schema)

    # Anti-overclaiming negative check: synthetic record MUST fail if relabeled clinician_validated
    forged = json.loads(json.dumps(ner_rec))
    forged["validation_provenance"] = "clinician_validated"
    with pytest.raises(jsonschema.ValidationError):
        jsonschema.validate(instance=forged, schema=schema)


def test_write_dataset_v2_roundtrip(tmp_path):
    splits = ds2.build_dataset_v2(target_size=40, seed=99)
    written = ds2.write_dataset_v2(tmp_path, splits, write_ner_v1_jsonl=True)
    assert written["manifest_train"].exists()
    assert written["ner_train"].exists()

    lines = written["manifest_test"].read_text(encoding="utf-8").strip().splitlines()
    assert len(lines) == len(splits["test"])
