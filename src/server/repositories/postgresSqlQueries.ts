/**
 * Parameterized PostgreSQL query catalog aligned with db/migrations/001_initial_schema.sql.
 * Intended for Neon PostgreSQL execution via `pg` when DATABASE_URL is configured.
 */
export const POSTGRES_QUERIES = {
  findUserByEmail: `
    SELECT id, clinic_id, email, password_hash, role, full_name, credentials, is_active, created_at, updated_at
    FROM users
    WHERE LOWER(email) = LOWER($1)
    LIMIT 1
  `,
  listPatientsByClinic: `
    SELECT id, clinic_id, user_id, mrn, full_name, dob_or_age, sex, medical_history, current_medications, known_allergies, created_at, updated_at
    FROM patients
    WHERE clinic_id = $1
    ORDER BY created_at DESC
  `,
  insertEncounter: `
    INSERT INTO encounters (id, clinic_id, patient_id, created_by, attending_doctor_id, encounter_type, status)
    VALUES ($1, $2, $3, $4, $5, $6, $7)
    RETURNING *
  `,
  insertNoteVersion: `
    INSERT INTO soap_note_versions (
      id, encounter_id, transcript_id, version_number, status, soap_payload,
      documentation_confidence, parent_version_id, provenance, created_by
    )
    VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9, $10)
    RETURNING *
  `,
  approveNoteVersion: `
    UPDATE soap_note_versions
    SET status = 'approved', content_sha256 = $2, approved_by = $3, approved_at = NOW()
    WHERE id = $1 AND status <> 'approved'
    RETURNING *
  `,
  appendAuditLog: `
    INSERT INTO audit_logs (id, clinic_id, actor_user_id, actor_role, action, resource_type, resource_id, metadata, ip_hash, request_id)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10)
    RETURNING *
  `,
} as const;
