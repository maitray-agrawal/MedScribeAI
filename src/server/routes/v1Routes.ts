import crypto from 'node:crypto';
import { Router, type Request } from 'express';
import type { AppConfig } from '../config';
import type { ClinicalRepository } from '../repositories/clinicalRepository';
import {
  buildEvidenceSpanRecords,
  normalizeClinicalTranscriptText,
  type ASRAdapter,
  type ClinicalIEAdapter,
  type FaithfulnessVerifierAdapter,
  type SOAPGeneratorAdapter,
} from '../adapters/aiAdapters';
import {
  hashPassword,
  issueAuthToken,
  verifyPassword,
} from '../middleware/auth';
import { HttpError, getRequestId } from '../middleware/errorHandler';
import { assertClinicAccess, requireClinicParamAccess, requireRoles } from '../middleware/rbac';
import {
  computeSoapContentSha256,
  exportApprovedVersionToFhirR4,
  mergeDeterministicSafetyAlerts,
} from '../services/clinicalServices';
import {
  toPublicUser,
  type AuditLogRecord,
  type BillingSuggestionRecord,
  type EncounterStatus,
  type SafetyAlertRecord,
  type SoapNoteVersionRecord,
} from '../types';
import {
  approveNoteRequestSchema,
  audioUploadUrlRequestSchema,
  createEncounterRequestSchema,
  createPatientRequestSchema,
  createUserRequestSchema,
  editDraftRequestSchema,
  generateDraftRequestSchema,
  loginRequestSchema,
  pipelineStageRequestSchema,
  registerAudioRequestSchema,
  rejectNoteRequestSchema,
  transcribeRequestSchema,
  updateClinicRequestSchema,
  updatePatientRequestSchema,
  updateUserRequestSchema,
  verifyNoteRequestSchema,
} from '../validation/schemas';
import { validateBody } from '../validation/validateMiddleware';

export interface V1Dependencies {
  config: AppConfig;
  repo: ClinicalRepository;
  requireAuth: ReturnType<typeof import('../middleware/auth').createAuthMiddleware>;
  asrAdapter: ASRAdapter;
  ieAdapter: ClinicalIEAdapter;
  verifierAdapter: FaithfulnessVerifierAdapter;
  soapAdapter: SOAPGeneratorAdapter;
}

async function logAudit(
  repo: ClinicalRepository,
  req: Request,
  action: string,
  resourceType: string,
  resourceId: string,
  metadata: Record<string, unknown> = {}
): Promise<void> {
  if (!req.auth) return;
  const entry: AuditLogRecord = {
    id: crypto.randomUUID(),
    clinicId: req.auth.user.clinicId,
    actorUserId: req.auth.user.id,
    actorRole: req.auth.user.role,
    action,
    resourceType,
    resourceId,
    metadata,
    ipHash: req.ip ? crypto.createHash('sha256').update(req.ip).digest('hex').slice(0, 16) : null,
    requestId: getRequestId(req),
    createdAt: new Date().toISOString(),
  };
  await repo.appendAuditLog(entry);
}

export function createV1Router(deps: V1Dependencies): Router {
  const router = Router();
  const { config, repo, requireAuth, asrAdapter, ieAdapter, verifierAdapter, soapAdapter } = deps;

  router.get('/health', (_req, res) => {
    res.json({ status: 'ok', service: 'medscribe-api', version: 'v1' });
  });

  router.get('/ready', (_req, res) => {
    res.json({
      status: 'ready',
      databaseConfigured: Boolean(config.databaseUrl),
      geminiConfigured: Boolean(config.geminiApiKey),
    });
  });

  // -------------------------------------------------------------------------
  // Auth
  // -------------------------------------------------------------------------
  router.post('/auth/login', validateBody(loginRequestSchema), async (req, res, next) => {
    try {
      const { email, password } = req.body as { email: string; password: string };
      const user = await repo.findUserByEmail(email);
      if (!user || !user.isActive || !verifyPassword(password, user.passwordHash)) {
        throw new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid email or password.');
      }
      const nowSec = Math.floor(Date.now() / 1000);
      const jti = crypto.randomUUID();
      const exp = nowSec + config.tokenTtlSeconds;
      const accessToken = issueAuthToken(
        {
          sub: user.id,
          clinicId: user.clinicId,
          role: user.role,
          jti,
          iat: nowSec,
          exp,
        },
        config.authSecret
      );
      await repo.appendAuditLog({
        id: crypto.randomUUID(),
        clinicId: user.clinicId,
        actorUserId: user.id,
        actorRole: user.role,
        action: 'auth.login',
        resourceType: 'session',
        resourceId: jti,
        metadata: {},
        ipHash: null,
        requestId: getRequestId(req),
        createdAt: new Date().toISOString(),
      });
      res.json({
        accessToken,
        expiresAt: new Date(exp * 1000).toISOString(),
        user: toPublicUser(user),
      });
    } catch (err) {
      next(err);
    }
  });

  router.post('/auth/logout', requireAuth, async (req, res, next) => {
    try {
      await repo.revokeToken(req.auth!.tokenId, req.auth!.expiresAt);
      await logAudit(repo, req, 'auth.logout', 'session', req.auth!.tokenId);
      res.status(204).send();
    } catch (err) {
      next(err);
    }
  });

  router.get('/auth/me', requireAuth, (req, res) => {
    res.json({ user: req.auth!.user });
  });

  // -------------------------------------------------------------------------
  // Clinics & Staff Users
  // -------------------------------------------------------------------------
  router.get(
    '/clinics/:clinicId',
    requireAuth,
    requireClinicParamAccess('clinicId'),
    async (req, res, next) => {
      try {
        const clinic = await repo.findClinicById(req.params.clinicId);
        if (!clinic) throw new HttpError(404, 'CLINIC_NOT_FOUND', 'Clinic not found.');
        res.json({ clinic });
      } catch (err) {
        next(err);
      }
    }
  );

  router.patch(
    '/clinics/:clinicId',
    requireAuth,
    requireRoles('super_admin', 'clinic_admin'),
    requireClinicParamAccess('clinicId'),
    validateBody(updateClinicRequestSchema),
    async (req, res, next) => {
      try {
        const updated = await repo.updateClinic(req.params.clinicId, req.body);
        if (!updated) throw new HttpError(404, 'CLINIC_NOT_FOUND', 'Clinic not found.');
        await logAudit(repo, req, 'clinic.update', 'clinic', updated.id);
        res.json({ clinic: updated });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    '/clinics/:clinicId/users',
    requireAuth,
    requireRoles('super_admin', 'clinic_admin'),
    requireClinicParamAccess('clinicId'),
    async (req, res, next) => {
      try {
        const users = await repo.listUsersByClinic(req.params.clinicId);
        res.json({ users: users.map(toPublicUser) });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/clinics/:clinicId/users',
    requireAuth,
    requireRoles('super_admin', 'clinic_admin'),
    requireClinicParamAccess('clinicId'),
    validateBody(createUserRequestSchema),
    async (req, res, next) => {
      try {
        if (req.body.role === 'super_admin' && req.auth!.user.role !== 'super_admin') {
          throw new HttpError(403, 'FORBIDDEN_ROLE', 'Only super_admin can provision super_admin users.');
        }
        const now = new Date().toISOString();
        const created = await repo.createUser({
          id: `usr_${crypto.randomUUID().slice(0, 8)}`,
          clinicId: req.params.clinicId,
          email: req.body.email,
          passwordHash: hashPassword(req.body.password),
          role: req.body.role,
          fullName: req.body.fullName,
          credentials: req.body.credentials || null,
          isActive: true,
          createdAt: now,
          updatedAt: now,
        });
        await logAudit(repo, req, 'user.create', 'user', created.id, { role: created.role });
        res.status(201).json({ user: toPublicUser(created) });
      } catch (err) {
        next(err);
      }
    }
  );

  router.patch(
    '/clinics/:clinicId/users/:userId',
    requireAuth,
    requireRoles('super_admin', 'clinic_admin'),
    requireClinicParamAccess('clinicId'),
    validateBody(updateUserRequestSchema),
    async (req, res, next) => {
      try {
        const target = await repo.findUserById(req.params.userId);
        if (!target || target.clinicId !== req.params.clinicId) {
          throw new HttpError(404, 'USER_NOT_FOUND', 'User not found in clinic.');
        }
        const updated = await repo.updateUser(target.id, req.body);
        await logAudit(repo, req, 'user.update', 'user', target.id);
        res.json({ user: toPublicUser(updated!) });
      } catch (err) {
        next(err);
      }
    }
  );

  // -------------------------------------------------------------------------
  // Patients
  // -------------------------------------------------------------------------
  router.get(
    '/clinics/:clinicId/patients',
    requireAuth,
    requireRoles('super_admin', 'clinic_admin', 'doctor', 'receptionist'),
    requireClinicParamAccess('clinicId'),
    async (req, res, next) => {
      try {
        const q = typeof req.query.q === 'string' ? req.query.q : undefined;
        const patients = await repo.listPatientsByClinic(req.params.clinicId, q);
        res.json({ patients });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/clinics/:clinicId/patients',
    requireAuth,
    requireRoles('super_admin', 'clinic_admin', 'doctor', 'receptionist'),
    requireClinicParamAccess('clinicId'),
    validateBody(createPatientRequestSchema),
    async (req, res, next) => {
      try {
        const now = new Date().toISOString();
        const created = await repo.createPatient({
          id: `pat_${crypto.randomUUID().slice(0, 8)}`,
          clinicId: req.params.clinicId,
          userId: req.body.userId || null,
          mrn: req.body.mrn || null,
          fullName: req.body.fullName,
          dobOrAge: String(req.body.dobOrAge),
          sex: req.body.sex || null,
          medicalHistory: req.body.medicalHistory || null,
          currentMedications: req.body.currentMedications || null,
          knownAllergies: req.body.knownAllergies || null,
          createdAt: now,
          updatedAt: now,
        });
        await logAudit(repo, req, 'patient.create', 'patient', created.id);
        res.status(201).json({ patient: created });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/patients/:patientId', requireAuth, async (req, res, next) => {
    try {
      const patient = await repo.findPatientById(req.params.patientId);
      if (!patient) throw new HttpError(404, 'PATIENT_NOT_FOUND', 'Patient not found.');
      assertClinicAccess(req, patient.clinicId);
      if (req.auth!.user.role === 'patient' && patient.userId !== req.auth!.user.id) {
        throw new HttpError(403, 'FORBIDDEN_PATIENT_RECORD', 'Patients may only view their own record.');
      }
      res.json({ patient });
    } catch (err) {
      next(err);
    }
  });

  router.patch(
    '/patients/:patientId',
    requireAuth,
    requireRoles('super_admin', 'clinic_admin', 'doctor', 'receptionist'),
    validateBody(updatePatientRequestSchema),
    async (req, res, next) => {
      try {
        const patient = await repo.findPatientById(req.params.patientId);
        if (!patient) throw new HttpError(404, 'PATIENT_NOT_FOUND', 'Patient not found.');
        assertClinicAccess(req, patient.clinicId);
        const patch = {
          ...req.body,
          ...(req.body.dobOrAge !== undefined ? { dobOrAge: String(req.body.dobOrAge) } : {}),
        };
        const updated = await repo.updatePatient(patient.id, patch);
        await logAudit(repo, req, 'patient.update', 'patient', patient.id);
        res.json({ patient: updated });
      } catch (err) {
        next(err);
      }
    }
  );

  // -------------------------------------------------------------------------
  // Encounters, Audio, Transcription, IE, Verification, SOAP Versioning
  // -------------------------------------------------------------------------
  router.get(
    '/clinics/:clinicId/encounters',
    requireAuth,
    requireClinicParamAccess('clinicId'),
    async (req, res, next) => {
      try {
        const patientId = typeof req.query.patientId === 'string' ? req.query.patientId : undefined;
        const status = typeof req.query.status === 'string' ? (req.query.status as EncounterStatus) : undefined;
        let encounters = await repo.listEncountersByClinic(req.params.clinicId, { patientId, status });
        if (req.auth!.user.role === 'patient') {
          const allowedPatients = new Set(
            (await repo.listPatientsByClinic(req.params.clinicId))
              .filter((p) => p.userId === req.auth!.user.id)
              .map((p) => p.id)
          );
          encounters = encounters.filter((e) => allowedPatients.has(e.patientId));
        }
        res.json({ encounters });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/clinics/:clinicId/encounters',
    requireAuth,
    requireRoles('super_admin', 'clinic_admin', 'doctor', 'receptionist'),
    requireClinicParamAccess('clinicId'),
    validateBody(createEncounterRequestSchema),
    async (req, res, next) => {
      try {
        const patient = await repo.findPatientById(req.body.patientId);
        if (!patient || patient.clinicId !== req.params.clinicId) {
          throw new HttpError(404, 'PATIENT_NOT_FOUND', 'Patient does not belong to clinic.');
        }
        const now = new Date().toISOString();
        const encounter = await repo.createEncounter({
          id: `enc_${crypto.randomUUID().slice(0, 8)}`,
          clinicId: req.params.clinicId,
          patientId: patient.id,
          createdBy: req.auth!.user.id,
          attendingDoctorId: req.body.attendingDoctorId || (req.auth!.user.role === 'doctor' ? req.auth!.user.id : null),
          encounterType: req.body.encounterType || 'Primary Care Consultation',
          status: 'intake',
          currentVersionId: null,
          createdAt: now,
          updatedAt: now,
        });
        await logAudit(repo, req, 'encounter.create', 'encounter', encounter.id);
        res.status(201).json({ encounter });
      } catch (err) {
        next(err);
      }
    }
  );

  async function loadScopedEncounter(req: Request) {
    const encounter = await repo.findEncounterById(req.params.encounterId);
    if (!encounter) throw new HttpError(404, 'ENCOUNTER_NOT_FOUND', 'Encounter not found.');
    assertClinicAccess(req, encounter.clinicId);
    if (req.auth!.user.role === 'patient') {
      const pat = await repo.findPatientById(encounter.patientId);
      if (!pat || pat.userId !== req.auth!.user.id) {
        throw new HttpError(403, 'FORBIDDEN_PATIENT_RECORD', 'Access denied to another patient encounter.');
      }
    }
    return encounter;
  }

  router.get('/encounters/:encounterId', requireAuth, async (req, res, next) => {
    try {
      const encounter = await loadScopedEncounter(req);
      const patient = await repo.findPatientById(encounter.patientId);
      const transcripts = await repo.listTranscriptsByEncounter(encounter.id);
      const versions = await repo.listVersionsByEncounter(encounter.id);
      const currentVersion = encounter.currentVersionId
        ? await repo.findVersionById(encounter.currentVersionId)
        : versions[versions.length - 1] || null;

      // Restrict patient role from viewing unapproved AI drafts/internals
      const visibleVersions =
        req.auth!.user.role === 'patient'
          ? versions.filter((v) => v.status === 'approved')
          : versions;

      const safeCurrent =
        req.auth!.user.role === 'patient' && currentVersion?.status !== 'approved'
          ? visibleVersions[visibleVersions.length - 1] || null
          : currentVersion;

      const evidenceSpans = safeCurrent ? await repo.listEvidenceSpans(safeCurrent.id) : [];
      const safetyAlerts = safeCurrent ? await repo.listSafetyAlerts(safeCurrent.id) : [];
      const billingSuggestions = safeCurrent ? await repo.listBillingSuggestions(safeCurrent.id) : [];

      await logAudit(repo, req, 'encounter.view', 'encounter', encounter.id);
      res.json({
        encounter,
        patient,
        transcripts: req.auth!.user.role === 'patient' ? [] : transcripts,
        currentVersion: safeCurrent,
        versions: visibleVersions,
        evidenceSpans,
        safetyAlerts,
        billingSuggestions,
      });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/encounters/:encounterId/audio/upload-url',
    requireAuth,
    requireRoles('super_admin', 'clinic_admin', 'doctor', 'receptionist'),
    validateBody(audioUploadUrlRequestSchema),
    async (req, res, next) => {
      try {
        const enc = await loadScopedEncounter(req);
        const key = `${enc.clinicId}/${enc.id}/${crypto.randomUUID()}`;
        res.json({
          storageKey: key,
          uploadUrl: `${config.uploadBaseUrl}/${key}`,
          expiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/encounters/:encounterId/audio',
    requireAuth,
    requireRoles('super_admin', 'clinic_admin', 'doctor', 'receptionist'),
    validateBody(registerAudioRequestSchema),
    async (req, res, next) => {
      try {
        const enc = await loadScopedEncounter(req);
        const asset = await repo.createAudioAsset({
          id: `aud_${crypto.randomUUID().slice(0, 8)}`,
          encounterId: enc.id,
          storageKey: req.body.storageKey,
          mimeType: req.body.mimeType,
          sizeBytes: req.body.sizeBytes,
          durationSeconds: req.body.durationSeconds ?? null,
          sha256: req.body.sha256 ?? null,
          createdAt: new Date().toISOString(),
        });
        await logAudit(repo, req, 'audio.register', 'audio_asset', asset.id);
        res.status(201).json({ audioAsset: asset });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/encounters/:encounterId/transcribe',
    requireAuth,
    requireRoles('super_admin', 'clinic_admin', 'doctor', 'receptionist'),
    validateBody(transcribeRequestSchema),
    async (req, res, next) => {
      try {
        const enc = await loadScopedEncounter(req);
        const existing = await repo.listTranscriptsByEncounter(enc.id);
        let rawText = req.body.rawText as string | undefined;
        let normalizedText = rawText ? normalizeClinicalTranscriptText(rawText) : '';
        let languageCode = req.body.languageHint || 'en';
        let sourceType: 'manual' | 'asr' = req.body.sourceType || (rawText ? 'manual' : 'asr');
        let warnings: string[] = [];
        let manualReviewRequired = false;

        if (!rawText && req.body.audioAssetId) {
          const asset = await repo.findAudioAssetById(req.body.audioAssetId);
          if (!asset || asset.encounterId !== enc.id) {
            throw new HttpError(404, 'AUDIO_NOT_FOUND', 'Audio asset not found for encounter.');
          }
          const asrOut = await asrAdapter.transcribe(asset, languageCode);
          rawText = asrOut.rawTranscript;
          normalizedText = asrOut.normalizedTranscript;
          languageCode = asrOut.languageCode;
          warnings = asrOut.warnings;
          manualReviewRequired = asrOut.manualReviewRequired;
          sourceType = 'asr';
          await repo.createModelRun({
            id: `run_${crypto.randomUUID().slice(0, 8)}`,
            encounterId: enc.id,
            stage: 'asr',
            adapterName: asrAdapter.constructor.name,
            modelId: asrOut.modelId,
            checkpointVersion: asrOut.modelRevision,
            promptVersion: 'v1',
            latencyMs: asrOut.processingTimeMs,
            status: 'succeeded',
            createdAt: new Date().toISOString(),
          });
        }

        const transcript = await repo.createTranscript({
          id: `tr_${crypto.randomUUID().slice(0, 8)}`,
          encounterId: enc.id,
          audioAssetId: req.body.audioAssetId || null,
          versionNumber: existing.length + 1,
          sourceType,
          languageCode,
          rawText: rawText || '',
          normalizedText,
          createdAt: new Date().toISOString(),
        });
        await logAudit(repo, req, 'transcript.create', 'transcript', transcript.id, { sourceType });
        res.status(201).json({ transcript, warnings, manualReviewRequired });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/encounters/:encounterId/extract',
    requireAuth,
    requireRoles('super_admin', 'clinic_admin', 'doctor'),
    validateBody(pipelineStageRequestSchema),
    async (req, res, next) => {
      try {
        const enc = await loadScopedEncounter(req);
        const transcripts = await repo.listTranscriptsByEncounter(enc.id);
        const target = req.body.transcriptId
          ? transcripts.find((t) => t.id === req.body.transcriptId)
          : transcripts[transcripts.length - 1];
        if (!target) throw new HttpError(400, 'TRANSCRIPT_REQUIRED', 'Encounter has no transcript yet.');
        const extracted = await ieAdapter.extract(target.rawText);
        await repo.createModelRun({
          id: `run_${crypto.randomUUID().slice(0, 8)}`,
          encounterId: enc.id,
          stage: 'clinical_ie',
          adapterName: ieAdapter.constructor.name,
          modelId: ieAdapter.modelId,
          checkpointVersion: ieAdapter.modelRevision,
          promptVersion: 'v1',
          latencyMs: extracted.latencyMs,
          status: 'succeeded',
          createdAt: new Date().toISOString(),
        });
        res.json({ transcriptId: target.id, facts: extracted.facts, warnings: extracted.warnings });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/encounters/:encounterId/generate-draft',
    requireAuth,
    requireRoles('super_admin', 'doctor'),
    validateBody(generateDraftRequestSchema),
    async (req, res, next) => {
      try {
        const enc = await loadScopedEncounter(req);
        const patient = await repo.findPatientById(enc.patientId);
        if (!patient) throw new HttpError(404, 'PATIENT_NOT_FOUND', 'Patient not found.');

        const transcripts = await repo.listTranscriptsByEncounter(enc.id);
        const targetTx = req.body.transcriptId
          ? transcripts.find((t) => t.id === req.body.transcriptId)
          : transcripts[transcripts.length - 1];
        if (!targetTx) throw new HttpError(400, 'TRANSCRIPT_REQUIRED', 'Cannot generate SOAP draft without transcript.');

        const ie = await ieAdapter.extract(targetTx.rawText);
        const gen = await soapAdapter.generate({
          patientInfo: {
            id: patient.id,
            name: patient.fullName,
            age: patient.dobOrAge,
            sex: patient.sex || undefined,
            medicalHistory: patient.medicalHistory || undefined,
            currentMedications: patient.currentMedications || undefined,
            knownAllergies: patient.knownAllergies || undefined,
            encounterType: enc.encounterType,
          },
          transcript: targetTx.rawText,
          facts: ie.facts,
        });

        const mergedAlerts = mergeDeterministicSafetyAlerts(gen.soapNote, patient);
        gen.soapNote.safety_alerts = mergedAlerts;

        const verif = await verifierAdapter.verify(gen.soapNote, targetTx.rawText, targetTx.id);
        const prevVersions = await repo.listVersionsByEncounter(enc.id);
        const versionId = `ver_${crypto.randomUUID().slice(0, 8)}`;
        const now = new Date().toISOString();

        const createdVersion: SoapNoteVersionRecord = await repo.createNoteVersion({
          id: versionId,
          encounterId: enc.id,
          transcriptId: targetTx.id,
          versionNumber: prevVersions.length + 1,
          status: 'ai_draft',
          soapPayload: gen.soapNote,
          documentationConfidence: gen.soapNote.documentation_confidence || null,
          contentSha256: null,
          approvedBy: null,
          approvedAt: null,
          rejectedBy: null,
          rejectedAt: null,
          rejectionReason: null,
          parentVersionId: prevVersions[prevVersions.length - 1]?.id || null,
          provenance: 'ai_extracted',
          createdBy: req.auth!.user.id,
          createdAt: now,
        });

        const evidenceSpans = buildEvidenceSpanRecords(versionId, targetTx.id, verif.items);
        await repo.replaceEvidenceSpans(versionId, evidenceSpans);

        const alertRecords: SafetyAlertRecord[] = mergedAlerts.map((a, i) => ({
          id: `alt_${versionId}_${i + 1}`,
          soapVersionId: versionId,
          alertType: a.type,
          severity: a.severity,
          message: a.message,
          acknowledged: false,
          acknowledgedBy: null,
          acknowledgedAt: null,
          createdAt: now,
        }));
        await repo.replaceSafetyAlerts(versionId, alertRecords);

        const billingItems: BillingSuggestionRecord[] = [
          ...(gen.soapNote.billing_suggestions?.icd_10_codes || []).map((c, i) => ({
            id: `bill_icd_${versionId}_${i + 1}`,
            soapVersionId: versionId,
            codeType: 'ICD-10' as const,
            code: c.code,
            description: c.description,
            confidence: c.confidence,
            rationale: null,
            isConfirmedByDoctor: false,
            label: 'AI Suggestion - Verify before billing',
            createdAt: now,
          })),
          ...(gen.soapNote.billing_suggestions?.cpt_codes || []).map((c, i) => ({
            id: `bill_cpt_${versionId}_${i + 1}`,
            soapVersionId: versionId,
            codeType: 'CPT' as const,
            code: c.code,
            description: c.description,
            confidence: null,
            rationale: c.rationale,
            isConfirmedByDoctor: false,
            label: 'AI Suggestion - Verify before billing',
            createdAt: now,
          })),
        ];
        await repo.replaceBillingSuggestions(versionId, billingItems);
        await repo.updateEncounter(enc.id, { status: 'draft', currentVersionId: versionId });
        await repo.createModelRun({
          id: `run_${crypto.randomUUID().slice(0, 8)}`,
          encounterId: enc.id,
          stage: 'soap_generation',
          adapterName: soapAdapter.constructor.name,
          modelId: soapAdapter.modelId,
          checkpointVersion: soapAdapter.modelRevision,
          promptVersion: 'v1',
          latencyMs: gen.latencyMs,
          status: 'succeeded',
          createdAt: now,
        });
        await logAudit(repo, req, 'soap.generate_draft', 'soap_note_version', versionId);

        res.status(201).json({
          version: createdVersion,
          evidenceSpans,
          safetyAlerts: alertRecords,
          billingSuggestions: billingItems,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/encounters/:encounterId/verify',
    requireAuth,
    requireRoles('super_admin', 'doctor'),
    validateBody(verifyNoteRequestSchema),
    async (req, res, next) => {
      try {
        const enc = await loadScopedEncounter(req);
        const transcripts = await repo.listTranscriptsByEncounter(enc.id);
        const tx = req.body.transcriptId
          ? transcripts.find((t) => t.id === req.body.transcriptId)
          : transcripts[transcripts.length - 1];
        if (!tx) throw new HttpError(400, 'TRANSCRIPT_REQUIRED', 'Transcript required for verification.');

        const version = req.body.versionId
          ? await repo.findVersionById(req.body.versionId)
          : enc.currentVersionId
            ? await repo.findVersionById(enc.currentVersionId)
            : null;
        const soap = req.body.soapNote || version?.soapPayload;
        if (!soap) throw new HttpError(400, 'SOAP_REQUIRED', 'SOAP note version or payload is required.');

        const verif = await verifierAdapter.verify(soap, tx.rawText, tx.id);
        if (version) {
          const spans = buildEvidenceSpanRecords(version.id, tx.id, verif.items);
          await repo.replaceEvidenceSpans(version.id, spans);
        }
        res.json({ transcriptId: tx.id, verification: verif.items });
      } catch (err) {
        next(err);
      }
    }
  );

  router.put(
    '/encounters/:encounterId/draft',
    requireAuth,
    requireRoles('super_admin', 'doctor'),
    validateBody(editDraftRequestSchema),
    async (req, res, next) => {
      try {
        const enc = await loadScopedEncounter(req);
        const patient = await repo.findPatientById(enc.patientId);
        if (!patient) throw new HttpError(404, 'PATIENT_NOT_FOUND', 'Patient not found.');

        const versions = await repo.listVersionsByEncounter(enc.id);
        const latest = enc.currentVersionId
          ? await repo.findVersionById(enc.currentVersionId)
          : versions[versions.length - 1] || null;

        const now = new Date().toISOString();
        const nextStatus = req.body.status || 'draft';

        // If latest version is APPROVED or absent, spawn a brand new mutable draft version (never mutate approved!)
        if (!latest || latest.status === 'approved') {
          const newId = `ver_${crypto.randomUUID().slice(0, 8)}`;
          const newVersion = await repo.createNoteVersion({
            id: newId,
            encounterId: enc.id,
            transcriptId: latest?.transcriptId || null,
            versionNumber: versions.length + 1,
            status: nextStatus,
            soapPayload: req.body.soapNote,
            documentationConfidence: req.body.soapNote.documentation_confidence || null,
            contentSha256: null,
            approvedBy: null,
            approvedAt: null,
            rejectedBy: null,
            rejectedAt: null,
            rejectionReason: null,
            parentVersionId: latest?.id || null,
            provenance: 'clinician_edited',
            createdBy: req.auth!.user.id,
            createdAt: now,
          });
          await repo.updateEncounter(enc.id, {
            status: nextStatus === 'in_review' ? 'in_review' : 'draft',
            currentVersionId: newId,
          });
          await logAudit(repo, req, 'soap.create_draft_from_approved', 'soap_note_version', newId);
          res.json({ version: newVersion, createdNewVersion: true });
          return;
        }

        const mergedAlerts = mergeDeterministicSafetyAlerts(req.body.soapNote, patient);
        req.body.soapNote.safety_alerts = mergedAlerts;
        const updated = await repo.updateNoteVersion(latest.id, {
          status: nextStatus,
          soapPayload: req.body.soapNote,
          documentationConfidence: req.body.soapNote.documentation_confidence || latest.documentationConfidence,
          provenance: 'clinician_edited',
        });
        await repo.updateEncounter(enc.id, {
          status: nextStatus === 'in_review' ? 'in_review' : 'draft',
          currentVersionId: updated.id,
        });
        await logAudit(repo, req, 'soap.edit_draft', 'soap_note_version', updated.id);
        res.json({ version: updated, createdNewVersion: false });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get('/encounters/:encounterId/versions', requireAuth, async (req, res, next) => {
    try {
      const enc = await loadScopedEncounter(req);
      let versions = await repo.listVersionsByEncounter(enc.id);
      if (req.auth!.user.role === 'patient') {
        versions = versions.filter((v) => v.status === 'approved');
      }
      res.json({ versions });
    } catch (err) {
      next(err);
    }
  });

  router.get('/encounters/:encounterId/versions/:versionId', requireAuth, async (req, res, next) => {
    try {
      const enc = await loadScopedEncounter(req);
      const version = await repo.findVersionById(req.params.versionId);
      if (!version || version.encounterId !== enc.id) {
        throw new HttpError(404, 'VERSION_NOT_FOUND', 'Note version not found.');
      }
      if (req.auth!.user.role === 'patient' && version.status !== 'approved') {
        throw new HttpError(403, 'FORBIDDEN_DRAFT', 'Patients can only view approved clinical versions.');
      }
      res.json({
        version,
        evidenceSpans: await repo.listEvidenceSpans(version.id),
        safetyAlerts: await repo.listSafetyAlerts(version.id),
        billingSuggestions: await repo.listBillingSuggestions(version.id),
      });
    } catch (err) {
      next(err);
    }
  });

  // Strict immutable block on directly mutating an approved version
  router.patch('/encounters/:encounterId/versions/:versionId', requireAuth, requireRoles('super_admin', 'doctor'), async (req, res, next) => {
    try {
      const enc = await loadScopedEncounter(req);
      const version = await repo.findVersionById(req.params.versionId);
      if (!version || version.encounterId !== enc.id) {
        throw new HttpError(404, 'VERSION_NOT_FOUND', 'Note version not found.');
      }
      await repo.updateNoteVersion(version.id, { provenance: 'clinician_edited' });
      res.json({ version: await repo.findVersionById(version.id) });
    } catch (err) {
      next(err);
    }
  });

  router.post(
    '/encounters/:encounterId/approve',
    requireAuth,
    requireRoles('doctor'),
    validateBody(approveNoteRequestSchema),
    async (req, res, next) => {
      try {
        const enc = await loadScopedEncounter(req);
        const versions = await repo.listVersionsByEncounter(enc.id);
        const target = req.body.versionId
          ? await repo.findVersionById(req.body.versionId)
          : enc.currentVersionId
            ? await repo.findVersionById(enc.currentVersionId)
            : versions[versions.length - 1] || null;
        if (!target || target.encounterId !== enc.id) {
          throw new HttpError(404, 'VERSION_NOT_FOUND', 'No draft version available for approval.');
        }

        const hash = computeSoapContentSha256(target.soapPayload, enc.id, target.versionNumber);
        const approved = await repo.updateNoteVersion(target.id, {
          status: 'approved',
          contentSha256: hash,
          approvedBy: req.auth!.user.id,
          approvedAt: new Date().toISOString(),
        });
        await repo.updateEncounter(enc.id, {
          status: 'approved',
          currentVersionId: approved.id,
        });
        await logAudit(repo, req, 'soap.approve', 'soap_note_version', approved.id, {
          contentSha256: hash,
        });
        res.json({ version: approved });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/encounters/:encounterId/reject',
    requireAuth,
    requireRoles('doctor'),
    validateBody(rejectNoteRequestSchema),
    async (req, res, next) => {
      try {
        const enc = await loadScopedEncounter(req);
        const versions = await repo.listVersionsByEncounter(enc.id);
        const target = req.body.versionId
          ? await repo.findVersionById(req.body.versionId)
          : enc.currentVersionId
            ? await repo.findVersionById(enc.currentVersionId)
            : versions[versions.length - 1] || null;
        if (!target || target.encounterId !== enc.id) {
          throw new HttpError(404, 'VERSION_NOT_FOUND', 'No draft version available to return.');
        }
        const rejected = await repo.updateNoteVersion(target.id, {
          status: 'rejected',
          rejectedBy: req.auth!.user.id,
          rejectedAt: new Date().toISOString(),
          rejectionReason: req.body.reason,
        });
        await repo.updateEncounter(enc.id, { status: 'in_review' });
        await logAudit(repo, req, 'soap.reject', 'soap_note_version', rejected.id, { reason: req.body.reason });
        res.json({ version: rejected });
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    '/encounters/:encounterId/versions/:versionId/fhir',
    requireAuth,
    async (req, res, next) => {
      try {
        const enc = await loadScopedEncounter(req);
        const version = await repo.findVersionById(req.params.versionId);
        if (!version || version.encounterId !== enc.id) {
          throw new HttpError(404, 'VERSION_NOT_FOUND', 'Note version not found.');
        }
        const patient = await repo.findPatientById(enc.patientId);
        if (!patient) throw new HttpError(404, 'PATIENT_NOT_FOUND', 'Patient not found.');
        const clinic = await repo.findClinicById(enc.clinicId);
        const bundle = exportApprovedVersionToFhirR4(version, patient, clinic);
        await logAudit(repo, req, 'fhir.export', 'soap_note_version', version.id);
        res.json(bundle);
      } catch (err) {
        next(err);
      }
    }
  );

  router.get(
    '/clinics/:clinicId/audit-logs',
    requireAuth,
    requireRoles('super_admin', 'clinic_admin', 'doctor'),
    requireClinicParamAccess('clinicId'),
    async (req, res, next) => {
      try {
        const logs = await repo.listAuditLogsByClinic(req.params.clinicId);
        res.json({ auditLogs: logs });
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
