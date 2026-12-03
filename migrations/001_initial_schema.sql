-- MedScribeAI Neon PostgreSQL Initial Schema
-- Migration: 001_initial_schema.sql
-- Ownership: Express Application API is the sole DB writer; inference service holds zero DB credentials.

CREATE EXTENSION IF NOT EXISTS "pgcrypto";

CREATE TABLE IF NOT EXISTS schema_migrations (
  version TEXT PRIMARY KEY,
  checksum TEXT NOT NULL,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS clinics (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE RESTRICT,
  name TEXT NOT NULL,
  address TEXT,
  prescription_header TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'clinic_admin', 'doctor', 'receptionist', 'patient')),
  full_name TEXT NOT NULL,
  credentials TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_users_clinic_role ON users(clinic_id, role);

CREATE TABLE IF NOT EXISTS patients (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  mrn TEXT,
  full_name TEXT NOT NULL,
  dob_or_age TEXT NOT NULL,
  sex TEXT,
  medical_history TEXT,
  current_medications TEXT,
  known_allergies TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_patients_clinic_name ON patients(clinic_id, full_name);

CREATE TABLE IF NOT EXISTS encounters (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  patient_id UUID NOT NULL REFERENCES patients(id) ON DELETE RESTRICT,
  created_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  attending_doctor_id UUID REFERENCES users(id) ON DELETE RESTRICT,
  encounter_type TEXT NOT NULL DEFAULT 'Primary Care Consultation',
  status TEXT NOT NULL DEFAULT 'intake' CHECK (status IN ('intake', 'draft', 'in_review', 'approved')),
  current_version_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_encounters_clinic_status ON encounters(clinic_id, status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_encounters_patient ON encounters(patient_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audio_assets (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
  storage_key TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 26214400),
  duration_seconds NUMERIC(10, 2),
  sha256 TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audio_assets_encounter ON audio_assets(encounter_id);

CREATE TABLE IF NOT EXISTS transcripts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
  audio_asset_id UUID REFERENCES audio_assets(id) ON DELETE SET NULL,
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  source_type TEXT NOT NULL CHECK (source_type IN ('manual', 'asr')),
  language_code TEXT,
  raw_text TEXT NOT NULL,
  postprocessed_text TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (encounter_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_transcripts_encounter ON transcripts(encounter_id, version_number DESC);

CREATE TABLE IF NOT EXISTS soap_note_versions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  encounter_id UUID NOT NULL REFERENCES encounters(id) ON DELETE CASCADE,
  transcript_id UUID REFERENCES transcripts(id) ON DELETE SET NULL,
  version_number INTEGER NOT NULL CHECK (version_number >= 1),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'superseded')),
  soap_payload JSONB NOT NULL,
  documentation_confidence JSONB,
  content_sha256 TEXT NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  approved_by UUID REFERENCES users(id) ON DELETE RESTRICT,
  approved_at TIMESTAMPTZ,
  attestation_note TEXT,
  parent_version_id UUID REFERENCES soap_note_versions(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (encounter_id, version_number)
);

CREATE INDEX IF NOT EXISTS idx_soap_versions_encounter ON soap_note_versions(encounter_id, version_number DESC);
CREATE INDEX IF NOT EXISTS idx_soap_versions_status ON soap_note_versions(status);

CREATE TABLE IF NOT EXISTS clinical_evidence_spans (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  soap_version_id UUID NOT NULL REFERENCES soap_note_versions(id) ON DELETE CASCADE,
  transcript_id UUID REFERENCES transcripts(id) ON DELETE SET NULL,
  section TEXT NOT NULL CHECK (section IN ('S', 'O', 'A', 'P')),
  claim_path TEXT NOT NULL,
  claim_text TEXT NOT NULL,
  source_quote TEXT,
  start_offset INTEGER,
  end_offset INTEGER,
  epistemic_status TEXT NOT NULL DEFAULT 'uncertain' CHECK (epistemic_status IN ('present', 'absent', 'uncertain')),
  temporality TEXT NOT NULL DEFAULT 'unknown' CHECK (temporality IN ('current', 'past', 'planned', 'unknown')),
  provenance TEXT NOT NULL DEFAULT 'ai_extracted' CHECK (provenance IN ('ai_extracted', 'clinician_entered')),
  verification_status TEXT NOT NULL DEFAULT 'unknown' CHECK (verification_status IN ('supported', 'unknown', 'contradicted')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_evidence_spans_version ON clinical_evidence_spans(soap_version_id);

CREATE TABLE IF NOT EXISTS safety_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  soap_version_id UUID NOT NULL REFERENCES soap_note_versions(id) ON DELETE CASCADE,
  alert_type TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('High', 'Medium', 'Low')),
  message TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'deterministic',
  acknowledged_by UUID REFERENCES users(id) ON DELETE SET NULL,
  acknowledged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_safety_alerts_version ON safety_alerts(soap_version_id);

CREATE TABLE IF NOT EXISTS billing_suggestions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  soap_version_id UUID NOT NULL REFERENCES soap_note_versions(id) ON DELETE CASCADE,
  code_system TEXT NOT NULL CHECK (code_system IN ('ICD-10', 'CPT')),
  code TEXT NOT NULL,
  description TEXT NOT NULL,
  confidence TEXT,
  rationale TEXT,
  is_confirmed_by_doctor BOOLEAN NOT NULL DEFAULT FALSE,
  verify_before_billing BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_billing_suggestions_version ON billing_suggestions(soap_version_id);

CREATE TABLE IF NOT EXISTS model_runs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  encounter_id UUID REFERENCES encounters(id) ON DELETE CASCADE,
  stage TEXT NOT NULL CHECK (stage IN ('asr', 'langid', 'postprocess', 'ie', 'normalize', 'soap', 'verify', 'safety')),
  adapter_name TEXT NOT NULL,
  model_id TEXT NOT NULL,
  checkpoint_version TEXT,
  prompt_version TEXT,
  latency_ms INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL CHECK (status IN ('ok', 'skipped', 'error')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_model_runs_encounter ON model_runs(encounter_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  clinic_id UUID NOT NULL REFERENCES clinics(id) ON DELETE RESTRICT,
  actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
  actor_role TEXT,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_clinic_created ON audit_logs(clinic_id, created_at DESC);
