-- MedScribeAI Ticket B3 Reconciliation Migration
-- Migration: 003_b3_clinical_governance_and_state_machine.sql
-- Reconciles Book 1 and docs/DATA_MODEL.md across all 18 clinical governance tables
-- with clinic_id, created_at/updated_at, foreign keys, and DRAFT -> IN_REVIEW -> APPROVED | REJECTED state machine.

-- 1. Ensure created_at/updated_at and clinic_id consistency on existing tables
ALTER TABLE organizations
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE patients
  ADD COLUMN IF NOT EXISTS user_id UUID REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE audio_assets
  ADD COLUMN IF NOT EXISTS clinic_id UUID REFERENCES clinics(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE safety_alerts
  ADD COLUMN IF NOT EXISTS clinic_id UUID REFERENCES clinics(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE billing_suggestions
  ADD COLUMN IF NOT EXISTS clinic_id UUID REFERENCES clinics(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

ALTER TABLE model_runs
  ADD COLUMN IF NOT EXISTS clinic_id UUID REFERENCES clinics(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW();

-- 2. Clinic memberships (multi-clinic RBAC scoping)
CREATE TABLE IF NOT EXISTS clinic_memberships (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'clinic_admin', 'doctor', 'receptionist', 'patient')),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (clinic_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_clinic_memberships_user ON clinic_memberships(user_id, is_active);

-- 3. Patient consents
CREATE TABLE IF NOT EXISTS consents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  encounter_id UUID REFERENCES encounters(id) ON DELETE SET NULL,
  consent_type TEXT NOT NULL CHECK (consent_type IN ('recording', 'ai_documentation', 'data_sharing')),
  granted BOOLEAN NOT NULL,
  granted_by UUID REFERENCES users(id) ON DELETE SET NULL,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_consents_clinic_patient ON consents(clinic_id, patient_id);

-- 4. Reconciled transcript_versions table (clinic-scoped, immutable)
CREATE TABLE IF NOT EXISTS transcript_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
  audio_asset_id UUID REFERENCES audio_assets(id) ON DELETE SET NULL,
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  source_type TEXT NOT NULL CHECK (source_type IN ('manual', 'asr')),
  language_code TEXT,
  raw_text TEXT NOT NULL,
  postprocessed_text TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (encounter_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_transcript_versions_clinic_enc ON transcript_versions(clinic_id, encounter_id, version_number DESC);

-- 5. Update soap_note_versions for DRAFT -> IN_REVIEW -> APPROVED | REJECTED state machine
ALTER TABLE soap_note_versions
  ADD COLUMN IF NOT EXISTS clinic_id UUID REFERENCES clinics(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  ADD COLUMN IF NOT EXISTS rejected_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  ADD COLUMN IF NOT EXISTS rejected_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT;

ALTER TABLE soap_note_versions
  DROP CONSTRAINT IF EXISTS soap_note_versions_status_check;

ALTER TABLE soap_note_versions
  ADD CONSTRAINT soap_note_versions_status_check
  CHECK (status IN ('draft', 'in_review', 'approved', 'rejected', 'superseded'));

-- 6. Reconciled clinical_facts & evidence_spans
CREATE TABLE IF NOT EXISTS clinical_facts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  soap_version_id UUID NOT NULL REFERENCES soap_note_versions(id) ON DELETE CASCADE,
  transcript_version_id UUID REFERENCES transcript_versions(id) ON DELETE SET NULL,
  field_path TEXT NOT NULL,
  value TEXT NOT NULL,
  polarity TEXT NOT NULL CHECK (polarity IN ('present', 'absent', 'uncertain')),
  temporality TEXT NOT NULL DEFAULT 'current' CHECK (temporality IN ('current', 'past', 'planned', 'unknown')),
  experiencer TEXT NOT NULL DEFAULT 'patient' CHECK (experiencer IN ('patient', 'family', 'other', 'unknown')),
  provenance TEXT NOT NULL CHECK (provenance IN ('ai_extracted', 'clinician_entered')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_clinical_facts_clinic_version ON clinical_facts(clinic_id, soap_version_id);

CREATE TABLE IF NOT EXISTS evidence_spans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  clinical_fact_id UUID REFERENCES clinical_facts(id) ON DELETE CASCADE,
  soap_version_id UUID NOT NULL REFERENCES soap_note_versions(id) ON DELETE CASCADE,
  transcript_version_id UUID REFERENCES transcript_versions(id) ON DELETE SET NULL,
  section TEXT NOT NULL CHECK (section IN ('S', 'O', 'A', 'P')),
  claim_path TEXT NOT NULL,
  claim_text TEXT NOT NULL,
  source_quote TEXT,
  start_offset INTEGER,
  end_offset INTEGER,
  verification_status TEXT NOT NULL DEFAULT 'unknown' CHECK (verification_status IN ('supported', 'unknown', 'contradicted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_evidence_spans_clinic_version ON evidence_spans(clinic_id, soap_version_id);

-- 7. Immutable note_approvals table (actor, timestamp, note_version_id, sha256 content_hash)
CREATE TABLE IF NOT EXISTS note_approvals (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
  note_version_id UUID NOT NULL REFERENCES soap_note_versions(id) ON DELETE RESTRICT,
  actor_user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
  content_hash TEXT NOT NULL CHECK (length(content_hash) = 64),
  attestation_note TEXT,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_note_approvals_clinic_enc ON note_approvals(clinic_id, encounter_id, decided_at DESC);

-- 8. Reconciled audit_events (append-only)
CREATE TABLE IF NOT EXISTS audit_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role TEXT,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_events_clinic_created ON audit_events(clinic_id, created_at DESC);

-- 9. Model registry table
CREATE TABLE IF NOT EXISTS model_registry (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID REFERENCES clinics(id) ON DELETE CASCADE,
  model_id TEXT NOT NULL,
  stage TEXT NOT NULL CHECK (stage IN ('asr', 'langid', 'postprocess', 'ie', 'normalize', 'soap', 'verify')),
  provider TEXT NOT NULL,
  readiness TEXT NOT NULL,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 10. Append-only triggers for note_approvals, audit_events, and transcript_versions
CREATE OR REPLACE FUNCTION prevent_row_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Table % is append-only/immutable; UPDATE and DELETE are forbidden', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_note_approvals_immutable ON note_approvals;
CREATE TRIGGER trg_note_approvals_immutable
  BEFORE UPDATE OR DELETE ON note_approvals
  FOR EACH ROW
  EXECUTE FUNCTION prevent_row_mutation();

DROP TRIGGER IF EXISTS trg_audit_events_append_only ON audit_events;
CREATE TRIGGER trg_audit_events_append_only
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW
  EXECUTE FUNCTION prevent_row_mutation();

DROP TRIGGER IF EXISTS trg_transcript_versions_immutable ON transcript_versions;
CREATE TRIGGER trg_transcript_versions_immutable
  BEFORE UPDATE OR DELETE ON transcript_versions
  FOR EACH ROW
  EXECUTE FUNCTION prevent_row_mutation();
