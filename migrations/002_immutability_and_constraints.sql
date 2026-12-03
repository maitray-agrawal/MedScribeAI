-- MedScribeAI Immutability & Clinical Safety Constraints
-- Migration: 002_immutability_and_constraints.sql

-- 1. Enforce approval invariants on soap_note_versions
ALTER TABLE soap_note_versions
  DROP CONSTRAINT IF EXISTS chk_soap_approved_fields;

ALTER TABLE soap_note_versions
  ADD CONSTRAINT chk_soap_approved_fields
  CHECK (
    status <> 'approved'
    OR (
      approved_by IS NOT NULL
      AND approved_at IS NOT NULL
      AND length(content_sha256) = 64
    )
  );

-- 2. Prevent UPDATE or DELETE on approved SOAP note versions
CREATE OR REPLACE FUNCTION prevent_approved_note_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status = 'approved' THEN
      RAISE EXCEPTION 'Cannot delete an approved soap_note_versions row (id=%)', OLD.id;
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.status = 'approved' THEN
    RAISE EXCEPTION 'Approved soap_note_versions row is immutable (id=%); create a new draft version instead', OLD.id;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_soap_note_versions_immutable ON soap_note_versions;
CREATE TRIGGER trg_soap_note_versions_immutable
  BEFORE UPDATE OR DELETE ON soap_note_versions
  FOR EACH ROW
  EXECUTE FUNCTION prevent_approved_note_mutation();

-- 3. Prevent UPDATE or DELETE on append-only audit_logs
CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only; UPDATE and DELETE are forbidden';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_append_only ON audit_logs;
CREATE TRIGGER trg_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_log_mutation();

-- 4. Prevent UPDATE or DELETE on immutable transcripts
CREATE OR REPLACE FUNCTION prevent_transcript_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'transcripts rows are immutable; insert a new transcript version instead';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_transcripts_immutable ON transcripts;
CREATE TRIGGER trg_transcripts_immutable
  BEFORE UPDATE OR DELETE ON transcripts
  FOR EACH ROW
  EXECUTE FUNCTION prevent_transcript_mutation();
