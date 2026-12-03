-- MedScribeAI Clinical Platform — Initial Neon PostgreSQL Schema
-- Migration: 001_initial_schema.sql

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- 1. Organizations (Multi-tenant root)
CREATE TABLE IF NOT EXISTS organizations (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  name TEXT NOT NULL,
  plan_tier TEXT NOT NULL DEFAULT 'standard',
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Clinics (Tenant boundary)
CREATE TABLE IF NOT EXISTS clinics (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  address TEXT,
  prescription_header JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_clinics_organization_id ON clinics(organization_id);

-- 3. Users (Server-authoritative RBAC)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'clinic_admin', 'doctor', 'receptionist', 'patient')),
  full_name TEXT NOT NULL,
  credentials TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_clinic_id ON users(clinic_id);
CREATE INDEX IF NOT EXISTS idx_users_role ON users(role);

-- 3b. Revoked Auth Tokens (Persistent logout/revocation tracking across instances)
CREATE TABLE IF NOT EXISTS revoked_tokens (
  token_id TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires_at ON revoked_tokens(expires_at);

-- 4. Patients
CREATE TABLE IF NOT EXISTS patients (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  mrn TEXT,
  full_name TEXT NOT NULL,
  dob_or_age TEXT NOT NULL,
  sex TEXT,
  medical_history TEXT,
  current_medications TEXT,
  known_allergies TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (clinic_id, mrn)
);

CREATE INDEX IF NOT EXISTS idx_patients_clinic_id ON patients(clinic_id);

-- 5. Encounters
CREATE TABLE IF NOT EXISTS encounters (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  patient_id TEXT NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  attending_doctor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  encounter_type TEXT NOT NULL DEFAULT 'Primary Care Consultation',
  status TEXT NOT NULL DEFAULT 'intake' CHECK (status IN ('intake', 'draft', 'in_review', 'approved')),
  current_version_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_encounters_clinic_id ON encounters(clinic_id);
CREATE INDEX IF NOT EXISTS idx_encounters_patient_id ON encounters(patient_id);
CREATE INDEX IF NOT EXISTS idx_encounters_status ON encounters(status);

-- 6. Audio Assets (Object storage references; never raw audio blobs in DB)
CREATE TABLE IF NOT EXISTS audio_assets (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  encounter_id TEXT NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes BIGINT NOT NULL CHECK (size_bytes > 0),
  duration_seconds NUMERIC(10, 2),
  sha256 TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audio_assets_encounter_id ON audio_assets(encounter_id);

-- 7. Transcripts (Immutable transcript_vN with raw & normalized text)
CREATE TABLE IF NOT EXISTS transcripts (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  encounter_id TEXT NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
  audio_asset_id TEXT REFERENCES audio_assets(id) ON DELETE SET NULL,
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  source_type TEXT NOT NULL CHECK (source_type IN ('manual', 'asr')),
  language_code TEXT NOT NULL DEFAULT 'en',
  raw_text TEXT NOT NULL,
  normalized_text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (encounter_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_transcripts_encounter_id ON transcripts(encounter_id);

-- 8. SOAP Note Versions (Append-only once status = 'approved')
CREATE TABLE IF NOT EXISTS soap_note_versions (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  encounter_id TEXT NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
  transcript_id TEXT REFERENCES transcripts(id) ON DELETE SET NULL,
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  status TEXT NOT NULL CHECK (status IN ('ai_draft', 'draft', 'in_review', 'approved', 'rejected', 'superseded')),
  soap_payload JSONB NOT NULL,
  documentation_confidence JSONB,
  content_sha256 TEXT,
  approved_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  rejected_by TEXT REFERENCES users(id) ON DELETE RESTRICT,
  rejected_at TIMESTAMPTZ,
  rejection_reason TEXT,
  parent_version_id TEXT REFERENCES soap_note_versions(id) ON DELETE SET NULL,
  provenance TEXT NOT NULL DEFAULT 'ai_extracted' CHECK (provenance IN ('ai_extracted', 'clinician_edited')),
  created_by TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (encounter_id, version_number),
  CONSTRAINT chk_approved_fields_required CHECK (
    status <> 'approved' OR (content_sha256 IS NOT NULL AND approved_by IS NOT NULL AND approved_at IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_soap_versions_encounter_id ON soap_note_versions(encounter_id);
CREATE INDEX IF NOT EXISTS idx_soap_versions_status ON soap_note_versions(status);

-- Enforce immutability at the database level: prevent UPDATE or DELETE once status = 'approved'
CREATE OR REPLACE FUNCTION prevent_approved_soap_note_mutation()
RETURNS TRIGGER AS $$
BEGIN
  IF OLD.status = 'approved' THEN
    RAISE EXCEPTION 'Immutable record violation: cannot % approved soap_note_versions row (id=%)', TG_OP, OLD.id
      USING ERRCODE = 'check_violation';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_approved_soap_note_mutation ON soap_note_versions;
CREATE TRIGGER trg_prevent_approved_soap_note_mutation
  BEFORE UPDATE OR DELETE ON soap_note_versions
  FOR EACH ROW
  EXECUTE FUNCTION prevent_approved_soap_note_mutation();

-- 9. Clinical Evidence Spans (3-way verification & provenance)
CREATE TABLE IF NOT EXISTS clinical_evidence_spans (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  soap_version_id TEXT NOT NULL REFERENCES soap_note_versions(id) ON DELETE CASCADE,
  transcript_id TEXT NOT NULL REFERENCES transcripts(id) ON DELETE CASCADE,
  section TEXT NOT NULL CHECK (section IN ('S', 'O', 'A', 'P')),
  claim_path TEXT NOT NULL,
  claim_text TEXT NOT NULL,
  source_quote TEXT,
  start_offset INTEGER,
  end_offset INTEGER,
  verification_status TEXT NOT NULL CHECK (verification_status IN ('supported', 'uncertain', 'unsupported')),
  epistemic_status TEXT NOT NULL CHECK (epistemic_status IN ('present', 'absent', 'uncertain')),
  temporality TEXT NOT NULL CHECK (temporality IN ('current', 'past', 'planned', 'unknown')),
  provenance TEXT NOT NULL CHECK (provenance IN ('ai_extracted', 'clinician_entered')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_evidence_spans_soap_version_id ON clinical_evidence_spans(soap_version_id);
CREATE INDEX IF NOT EXISTS idx_evidence_spans_transcript_id ON clinical_evidence_spans(transcript_id);

-- 10. Safety Alerts
CREATE TABLE IF NOT EXISTS safety_alerts (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  soap_version_id TEXT NOT NULL REFERENCES soap_note_versions(id) ON DELETE CASCADE,
  alert_type TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('High', 'Medium', 'Low')),
  message TEXT NOT NULL,
  acknowledged BOOLEAN NOT NULL DEFAULT FALSE,
  acknowledged_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_safety_alerts_soap_version_id ON safety_alerts(soap_version_id);

-- 11. Billing Suggestions (Editable, Doctor-confirmed)
CREATE TABLE IF NOT EXISTS billing_suggestions (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  soap_version_id TEXT NOT NULL REFERENCES soap_note_versions(id) ON DELETE CASCADE,
  code_type TEXT NOT NULL CHECK (code_type IN ('ICD-10', 'CPT')),
  code TEXT NOT NULL,
  description TEXT NOT NULL,
  confidence TEXT,
  rationale TEXT,
  is_confirmed_by_doctor BOOLEAN NOT NULL DEFAULT FALSE,
  label TEXT NOT NULL DEFAULT 'AI Suggestion - Verify before billing',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_billing_suggestions_soap_version_id ON billing_suggestions(soap_version_id);

-- 12. Model Runs (Pipeline telemetry & traceability)
CREATE TABLE IF NOT EXISTS model_runs (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  encounter_id TEXT NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
  stage TEXT NOT NULL,
  adapter_name TEXT NOT NULL,
  model_id TEXT NOT NULL,
  checkpoint_version TEXT,
  prompt_version TEXT NOT NULL,
  latency_ms INTEGER NOT NULL CHECK (latency_ms >= 0),
  status TEXT NOT NULL CHECK (status IN ('succeeded', 'failed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_model_runs_encounter_id ON model_runs(encounter_id);

-- 13. Audit Logs (Append-only security & clinical audit trail)
CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  clinic_id TEXT NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  actor_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_hash TEXT,
  request_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_clinic_created_at ON audit_logs(clinic_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor_user_id ON audit_logs(actor_user_id);

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'Audit log violation: cannot % append-only audit_logs row (id=%)', TG_OP, OLD.id
    USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_audit_log_mutation ON audit_logs;
CREATE TRIGGER trg_prevent_audit_log_mutation
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_audit_log_mutation();
