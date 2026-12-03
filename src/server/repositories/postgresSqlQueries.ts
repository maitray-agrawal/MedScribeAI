/**
 * Parameterized PostgreSQL query catalog aligned with db/migrations/001_initial_schema.sql.
 * All queries strictly bind parameters ($1, $2, ...) without string interpolation of values.
 */
export const POSTGRES_QUERIES = {
  ping: `SELECT 1 AS ok`,

  revokeToken: `
    INSERT INTO revoked_tokens (token_id, expires_at)
    VALUES ($1, $2::timestamptz)
    ON CONFLICT (token_id) DO UPDATE SET expires_at = EXCLUDED.expires_at
  `,
  isTokenRevoked: `
    SELECT 1
    FROM revoked_tokens
    WHERE token_id = $1 AND expires_at > NOW()
    LIMIT 1
  `,

  findClinicById: `
    SELECT id, organization_id, name, address, prescription_header, status, created_at, updated_at
    FROM clinics
    WHERE id = $1
    LIMIT 1
  `,
  updateClinic: `
    UPDATE clinics
    SET name = COALESCE($2, name),
        address = CASE WHEN $3::boolean THEN $4 ELSE address END,
        prescription_header = COALESCE($5::jsonb, prescription_header),
        updated_at = NOW()
    WHERE id = $1
    RETURNING id, organization_id, name, address, prescription_header, status, created_at, updated_at
  `,

  findUserByEmail: `
    SELECT id, clinic_id, email, password_hash, role, full_name, credentials, is_active, created_at, updated_at
    FROM users
    WHERE LOWER(email) = LOWER($1)
    LIMIT 1
  `,
  findUserById: `
    SELECT id, clinic_id, email, password_hash, role, full_name, credentials, is_active, created_at, updated_at
    FROM users
    WHERE id = $1
    LIMIT 1
  `,
  findUserByIdScoped: `
    SELECT id, clinic_id, email, password_hash, role, full_name, credentials, is_active, created_at, updated_at
    FROM users
    WHERE id = $1 AND clinic_id = $2
    LIMIT 1
  `,
  listUsersByClinic: `
    SELECT id, clinic_id, email, password_hash, role, full_name, credentials, is_active, created_at, updated_at
    FROM users
    WHERE clinic_id = $1
    ORDER BY created_at ASC
  `,
  insertUser: `
    INSERT INTO users (id, clinic_id, email, password_hash, role, full_name, credentials, is_active, created_at, updated_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $10::timestamptz)
    RETURNING id, clinic_id, email, password_hash, role, full_name, credentials, is_active, created_at, updated_at
  `,

  listPatientsByClinic: `
    SELECT id, clinic_id, user_id, mrn, full_name, dob_or_age, sex, medical_history, current_medications, known_allergies, created_at, updated_at
    FROM patients
    WHERE clinic_id = $1
    ORDER BY created_at DESC
  `,
  listPatientsByClinicSearch: `
    SELECT id, clinic_id, user_id, mrn, full_name, dob_or_age, sex, medical_history, current_medications, known_allergies, created_at, updated_at
    FROM patients
    WHERE clinic_id = $1
      AND (LOWER(full_name) LIKE LOWER($2) ESCAPE '\\' OR LOWER(COALESCE(mrn, '')) LIKE LOWER($2) ESCAPE '\\')
    ORDER BY created_at DESC
  `,
  findPatientById: `
    SELECT id, clinic_id, user_id, mrn, full_name, dob_or_age, sex, medical_history, current_medications, known_allergies, created_at, updated_at
    FROM patients
    WHERE id = $1
    LIMIT 1
  `,
  findPatientByIdScoped: `
    SELECT id, clinic_id, user_id, mrn, full_name, dob_or_age, sex, medical_history, current_medications, known_allergies, created_at, updated_at
    FROM patients
    WHERE id = $1 AND clinic_id = $2
    LIMIT 1
  `,
  insertPatient: `
    INSERT INTO patients (id, clinic_id, user_id, mrn, full_name, dob_or_age, sex, medical_history, current_medications, known_allergies, created_at, updated_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::timestamptz, $12::timestamptz)
    RETURNING id, clinic_id, user_id, mrn, full_name, dob_or_age, sex, medical_history, current_medications, known_allergies, created_at, updated_at
  `,

  findEncounterById: `
    SELECT id, clinic_id, patient_id, created_by, attending_doctor_id, encounter_type, status, current_version_id, created_at, updated_at
    FROM encounters
    WHERE id = $1
    LIMIT 1
  `,
  findEncounterByIdScoped: `
    SELECT id, clinic_id, patient_id, created_by, attending_doctor_id, encounter_type, status, current_version_id, created_at, updated_at
    FROM encounters
    WHERE id = $1 AND clinic_id = $2
    LIMIT 1
  `,
  lockEncounterForUpdate: `
    SELECT id, clinic_id
    FROM encounters
    WHERE id = $1
    FOR UPDATE
  `,
  lockPatientForEncounter: `
    SELECT clinic_id
    FROM patients
    WHERE id = $1
    LIMIT 1
  `,
  insertEncounter: `
    INSERT INTO encounters (id, clinic_id, patient_id, created_by, attending_doctor_id, encounter_type, status, current_version_id, created_at, updated_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz, $10::timestamptz)
    RETURNING id, clinic_id, patient_id, created_by, attending_doctor_id, encounter_type, status, current_version_id, created_at, updated_at
  `,

  insertAudioAsset: `
    INSERT INTO audio_assets (id, encounter_id, storage_key, mime_type, size_bytes, duration_seconds, sha256, created_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz)
    RETURNING id, encounter_id, storage_key, mime_type, size_bytes, duration_seconds, sha256, created_at
  `,
  findAudioAssetById: `
    SELECT a.id, a.encounter_id, a.storage_key, a.mime_type, a.size_bytes, a.duration_seconds, a.sha256, a.created_at
    FROM audio_assets a
    JOIN encounters e ON e.id = a.encounter_id
    WHERE a.id = $1 AND ($2::text IS NULL OR e.clinic_id = $2)
    LIMIT 1
  `,
  listAudioAssetsByEncounter: `
    SELECT a.id, a.encounter_id, a.storage_key, a.mime_type, a.size_bytes, a.duration_seconds, a.sha256, a.created_at
    FROM audio_assets a
    JOIN encounters e ON e.id = a.encounter_id
    WHERE a.encounter_id = $1 AND ($2::text IS NULL OR e.clinic_id = $2)
    ORDER BY a.created_at ASC
  `,

  insertTranscript: `
    INSERT INTO transcripts (id, encounter_id, audio_asset_id, version_number, source_type, language_code, raw_text, normalized_text, created_at)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::timestamptz)
    RETURNING id, encounter_id, audio_asset_id, version_number, source_type, language_code, raw_text, normalized_text, created_at
  `,
  findTranscriptById: `
    SELECT t.id, t.encounter_id, t.audio_asset_id, t.version_number, t.source_type, t.language_code, t.raw_text, t.normalized_text, t.created_at
    FROM transcripts t
    JOIN encounters e ON e.id = t.encounter_id
    WHERE t.id = $1 AND ($2::text IS NULL OR e.clinic_id = $2)
    LIMIT 1
  `,
  listTranscriptsByEncounter: `
    SELECT t.id, t.encounter_id, t.audio_asset_id, t.version_number, t.source_type, t.language_code, t.raw_text, t.normalized_text, t.created_at
    FROM transcripts t
    JOIN encounters e ON e.id = t.encounter_id
    WHERE t.encounter_id = $1 AND ($2::text IS NULL OR e.clinic_id = $2)
    ORDER BY t.version_number ASC
  `,

  listVersionsByEncounter: `
    SELECT v.id, v.encounter_id, v.transcript_id, v.version_number, v.status, v.soap_payload,
           v.documentation_confidence, v.content_sha256, v.approved_by, v.approved_at,
           v.rejected_by, v.rejected_at, v.rejection_reason, v.parent_version_id,
           v.provenance, v.created_by, v.created_at
    FROM soap_note_versions v
    JOIN encounters e ON e.id = v.encounter_id
    WHERE v.encounter_id = $1 AND ($2::text IS NULL OR e.clinic_id = $2)
    ORDER BY v.version_number ASC
  `,
  findVersionById: `
    SELECT v.id, v.encounter_id, v.transcript_id, v.version_number, v.status, v.soap_payload,
           v.documentation_confidence, v.content_sha256, v.approved_by, v.approved_at,
           v.rejected_by, v.rejected_at, v.rejection_reason, v.parent_version_id,
           v.provenance, v.created_by, v.created_at
    FROM soap_note_versions v
    JOIN encounters e ON e.id = v.encounter_id
    WHERE v.id = $1 AND ($2::text IS NULL OR e.clinic_id = $2)
    LIMIT 1
  `,
  lockVersionForUpdate: `
    SELECT v.id, v.encounter_id, v.transcript_id, v.version_number, v.status, v.soap_payload,
           v.documentation_confidence, v.content_sha256, v.approved_by, v.approved_at,
           v.rejected_by, v.rejected_at, v.rejection_reason, v.parent_version_id,
           v.provenance, v.created_by, v.created_at
    FROM soap_note_versions v
    JOIN encounters e ON e.id = v.encounter_id
    WHERE v.id = $1 AND ($2::text IS NULL OR e.clinic_id = $2)
    FOR UPDATE OF v
  `,
  insertNoteVersion: `
    INSERT INTO soap_note_versions (
      id, encounter_id, transcript_id, version_number, status, soap_payload,
      documentation_confidence, content_sha256, approved_by, approved_at,
      rejected_by, rejected_at, rejection_reason, parent_version_id,
      provenance, created_by, created_at
    )
    VALUES (
      $1, $2, $3, $4, $5, $6::jsonb,
      $7::jsonb, $8, $9, $10::timestamptz,
      $11, $12::timestamptz, $13, $14,
      $15, $16, $17::timestamptz
    )
    RETURNING id, encounter_id, transcript_id, version_number, status, soap_payload,
              documentation_confidence, content_sha256, approved_by, approved_at,
              rejected_by, rejected_at, rejection_reason, parent_version_id,
              provenance, created_by, created_at
  `,
  approveNoteVersion: `
    UPDATE soap_note_versions
    SET status = 'approved', content_sha256 = $2, approved_by = $3, approved_at = NOW()
    WHERE id = $1 AND status <> 'approved'
    RETURNING id, encounter_id, transcript_id, version_number, status, soap_payload,
              documentation_confidence, content_sha256, approved_by, approved_at,
              rejected_by, rejected_at, rejection_reason, parent_version_id,
              provenance, created_by, created_at
  `,

  deleteEvidenceSpansByVersion: `DELETE FROM clinical_evidence_spans WHERE soap_version_id = $1`,
  insertEvidenceSpan: `
    INSERT INTO clinical_evidence_spans (
      id, soap_version_id, transcript_id, section, claim_path, claim_text,
      source_quote, start_offset, end_offset, verification_status,
      epistemic_status, temporality, provenance, created_at
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::timestamptz)
  `,
  listEvidenceSpans: `
    SELECT s.id, s.soap_version_id, s.transcript_id, s.section, s.claim_path, s.claim_text,
           s.source_quote, s.start_offset, s.end_offset, s.verification_status,
           s.epistemic_status, s.temporality, s.provenance, s.created_at
    FROM clinical_evidence_spans s
    JOIN soap_note_versions v ON v.id = s.soap_version_id
    JOIN encounters e ON e.id = v.encounter_id
    WHERE s.soap_version_id = $1 AND ($2::text IS NULL OR e.clinic_id = $2)
    ORDER BY s.created_at ASC, s.id ASC
  `,

  deleteSafetyAlertsByVersion: `DELETE FROM safety_alerts WHERE soap_version_id = $1`,
  insertSafetyAlert: `
    INSERT INTO safety_alerts (
      id, soap_version_id, alert_type, severity, message,
      acknowledged, acknowledged_by, acknowledged_at, created_at
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8::timestamptz, $9::timestamptz)
  `,
  listSafetyAlerts: `
    SELECT a.id, a.soap_version_id, a.alert_type, a.severity, a.message,
           a.acknowledged, a.acknowledged_by, a.acknowledged_at, a.created_at
    FROM safety_alerts a
    JOIN soap_note_versions v ON v.id = a.soap_version_id
    JOIN encounters e ON e.id = v.encounter_id
    WHERE a.soap_version_id = $1 AND ($2::text IS NULL OR e.clinic_id = $2)
    ORDER BY a.created_at ASC, a.id ASC
  `,

  deleteBillingByVersion: `DELETE FROM billing_suggestions WHERE soap_version_id = $1`,
  insertBillingSuggestion: `
    INSERT INTO billing_suggestions (
      id, soap_version_id, code_type, code, description, confidence,
      rationale, is_confirmed_by_doctor, label, created_at
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamptz)
  `,
  listBillingSuggestions: `
    SELECT b.id, b.soap_version_id, b.code_type, b.code, b.description, b.confidence,
           b.rationale, b.is_confirmed_by_doctor, b.label, b.created_at
    FROM billing_suggestions b
    JOIN soap_note_versions v ON v.id = b.soap_version_id
    JOIN encounters e ON e.id = v.encounter_id
    WHERE b.soap_version_id = $1 AND ($2::text IS NULL OR e.clinic_id = $2)
    ORDER BY b.created_at ASC, b.id ASC
  `,

  insertModelRun: `
    INSERT INTO model_runs (
      id, encounter_id, stage, adapter_name, model_id,
      checkpoint_version, prompt_version, latency_ms, status, created_at
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::timestamptz)
    RETURNING id, encounter_id, stage, adapter_name, model_id, checkpoint_version, prompt_version, latency_ms, status, created_at
  `,
  listModelRunsByEncounter: `
    SELECT m.id, m.encounter_id, m.stage, m.adapter_name, m.model_id, m.checkpoint_version,
           m.prompt_version, m.latency_ms, m.status, m.created_at
    FROM model_runs m
    JOIN encounters e ON e.id = m.encounter_id
    WHERE m.encounter_id = $1 AND ($2::text IS NULL OR e.clinic_id = $2)
    ORDER BY m.created_at ASC
  `,

  appendAuditLog: `
    INSERT INTO audit_logs (
      id, clinic_id, actor_user_id, actor_role, action,
      resource_type, resource_id, metadata_json, ip_hash, request_id, created_at
    )
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11::timestamptz)
    RETURNING id, clinic_id, actor_user_id, actor_role, action, resource_type, resource_id, metadata_json, ip_hash, request_id, created_at
  `,
  listAuditLogsByClinic: `
    SELECT id, clinic_id, actor_user_id, actor_role, action, resource_type, resource_id, metadata_json, ip_hash, request_id, created_at
    FROM audit_logs
    WHERE clinic_id = $1
    ORDER BY created_at DESC
    LIMIT $2
  `,
} as const;
