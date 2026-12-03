-- MedScribeAI A6 PostgreSQL Runtime & Governance Fixes
-- Migration: 004_a6_postgres_runtime_fixes.sql
-- Fixes runtime constraint drift between PgClinicalStore and migrations 001..003,
-- and adds persistent token revocation for multi-process/restart logout safety.

-- 1. Allow 'rejected' encounter status matching PgClinicalStore.rejectVersion()
ALTER TABLE encounters
  DROP CONSTRAINT IF EXISTS encounters_status_check;

ALTER TABLE encounters
  ADD CONSTRAINT encounters_status_check
  CHECK (status IN ('intake', 'draft', 'in_review', 'approved', 'rejected'));

-- 2. Persistent JWT revocation table so logout remains effective across API restarts
CREATE TABLE IF NOT EXISTS revoked_tokens (
  jti TEXT PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_revoked_tokens_expires ON revoked_tokens(expires_at);
