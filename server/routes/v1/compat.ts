import { Router } from 'express';
import { z } from 'zod';
import { GeminiSOAPGeneratorAdapter } from '../../adapters/geminiSoapAdapter';
import { RemoteQwenSOAPAdapter } from '../../adapters/httpInferenceAdapter';
import {
  ASRAdapter,
  ClinicalIEAdapter,
  ConceptNormalizerAdapter,
  LanguageIdAdapter,
  PostprocessorAdapter,
} from '../../adapters/types';
import { ServerConfig } from '../../config/env';
import { ClinicalStore } from '../../db/store';
import { AuthenticatedRequest, createAuthMiddleware } from '../../middleware/auth';
import { HttpError } from '../../middleware/security';
import { ApprovalsService } from '../../services/approvalsService';
import { AuditService } from '../../services/auditService';
import { runDeterministicSafetyEngine } from '../../services/drugSafety';
import { ExtractionService } from '../../services/extractionService';
import { VerificationService } from '../../services/verificationService';
import { SessionClaims } from '../../types/auth';
import {
  EvidenceSpanRecord,
  SOAPNotePayload,
  SOAPNoteSchema,
} from '../../types/clinical';
import { LegacyPatientInfoSchema } from '../../types/api';
import { computeSoapContentHash } from '../../utils/crypto';
import { assertAudioBase64WithinLimit, detectScriptLabel } from '../../utils/audio';
import { parseBody } from '../validate';

const StandaloneTranscribeSchema = z.object({
  encounterId: z.string().uuid().optional(),
  audioBase64: z.string().min(1).max(35000000),
  audioMimeType: z.string().max(120).default('audio/webm'),
  language: z.string().max(20).optional(),
  languageHint: z.string().max(20).optional(),
});

const ExtractRequestSchema = z.object({
  transcript: z.string().max(200000).optional(),
  languageCode: z.string().max(20).optional(),
});

const VerifyRequestSchema = z.object({
  transcript: z.string().min(1).max(200000),
  transcriptId: z.string().uuid().optional(),
  soapNote: SOAPNoteSchema,
  patientInfo: LegacyPatientInfoSchema,
});

const StandaloneDraftRequestSchema = z
  .object({
    patientInfo: LegacyPatientInfoSchema,
    transcript: z.string().max(200000).optional(),
    audioBase64: z.string().max(35000000).optional(),
    audioMimeType: z.string().max(120).optional(),
    provider: z.enum(['gemini', 'qwen', 'auto']).default('auto'),
  })
  .refine(
    (d) => Boolean((d.transcript && d.transcript.trim()) || (d.audioBase64 && d.audioBase64.trim())),
    { message: 'Either transcript or audioBase64 is required.' }
  );

const SaveVersionSchema = z.object({
  soapNote: SOAPNoteSchema,
  status: z.string().optional(),
  reviewComment: z.string().max(1000).optional(),
});

function toFrontendEvidenceSpan(
  span: Omit<EvidenceSpanRecord, 'id' | 'soapVersionId' | 'createdAt'>
) {
  const label =
    span.verificationStatus === 'supported'
      ? ('SUPPORTED' as const)
      : span.verificationStatus === 'contradicted'
      ? ('CONTRADICTED' as const)
      : ('NOT_ESTABLISHED' as const);

  const section =
    span.section === 'S'
      ? 'subjective'
      : span.section === 'O'
      ? 'objective'
      : span.section === 'A'
      ? 'assessment'
      : 'plan';

  return {
    section,
    field: span.claimPath,
    claim: span.claimText,
    label,
    transcriptQuote: span.sourceQuote ?? undefined,
    startOffset: span.startOffset ?? undefined,
    endOffset: span.endOffset ?? undefined,
  };
}

async function authorizeEncounter(
  store: ClinicalStore,
  encounterId: string,
  actor: SessionClaims
) {
  const encounter = await store.getEncounter(encounterId);
  if (!encounter) {
    throw new HttpError(404, 'Encounter not found', 'VALIDATION_ERROR');
  }
  if (actor.role !== 'super_admin' && encounter.clinicId !== actor.clinicId) {
    throw new HttpError(403, 'Cross-clinic access forbidden', 'FORBIDDEN');
  }
  return encounter;
}

export interface CompatRouterDeps {
  config: ServerConfig;
  store: ClinicalStore;
  authMw: ReturnType<typeof createAuthMiddleware>;
  asrAdapter: ASRAdapter;
  langIdAdapter: LanguageIdAdapter;
  postprocessorAdapter: PostprocessorAdapter;
  ieAdapter: ClinicalIEAdapter;
  normalizerAdapter: ConceptNormalizerAdapter;
  extractionService: ExtractionService;
  geminiAdapter: GeminiSOAPGeneratorAdapter;
  qwenAdapter: RemoteQwenSOAPAdapter;
  verificationService: VerificationService;
  approvalsService: ApprovalsService;
  auditService: AuditService;
}

/**
 * Non-breaking compatibility routes aligning frontend client paths with
 * canonical backend services and clinical safety invariants.
 */
export function createCompatRouter(deps: CompatRouterDeps): Router {
  const router = Router();
  const {
    config,
    store,
    authMw,
    asrAdapter,
    langIdAdapter,
    postprocessorAdapter,
    ieAdapter,
    normalizerAdapter,
    extractionService,
    geminiAdapter,
    qwenAdapter,
    verificationService,
    approvalsService,
    auditService,
  } = deps;

  // Standalone audio transcription compatible with frontend apiClient.transcribeAudio
  router.post(
    '/api/v1/audio/transcribe',
    authMw.requireAuth,
    authMw.requireRole('clinic_admin', 'doctor', 'receptionist'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const body = parseBody(StandaloneTranscribeSchema, req.body);
        assertAudioBase64WithinLimit(body.audioBase64, config.maxAudioBytes);
        if (body.encounterId) {
          await authorizeEncounter(store, body.encounterId, req.auth!);
        }

        const asr = await asrAdapter.transcribe({
          audioBase64: body.audioBase64,
          mimeType: body.audioMimeType,
          languageHint: body.languageHint ?? body.language,
        });
        const lang = await langIdAdapter.detect({
          text: asr.rawText,
          audioBase64: body.audioBase64,
        });
        const detectedLanguage =
          lang.languageCode || asr.detectedLanguage || body.languageHint || body.language || 'en';
        const post = await postprocessorAdapter.postprocess({
          rawText: asr.rawText,
          languageCode: detectedLanguage,
        });

        res.status(200).json({
          rawText: asr.rawText,
          rawTranscript: asr.rawText,
          normalizedText: post.postprocessedText,
          postprocessedText: post.postprocessedText,
          language: detectedLanguage,
          script: detectScriptLabel(asr.rawText),
          uncertainSpans: [],
          warnings: [],
          manualReviewRequired: true,
          source: 'audio',
          modelId: asr.modelId,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // Encounter-scoped and standalone Clinical IE + Concept Normalization (candidates only)
  const handleExtract = async (
    req: AuthenticatedRequest,
    encounterId?: string
  ) => {
    const body = parseBody(ExtractRequestSchema, req.body || {});
    let transcriptText = body.transcript?.trim() || '';
    let languageCode: string | null = body.languageCode ?? null;

    if (encounterId) {
      await authorizeEncounter(store, encounterId, req.auth!);
      const transcripts = await store.listTranscripts(encounterId);
      const latest = transcripts[0];
      if (!transcriptText && latest) {
        transcriptText = latest.postprocessedText || latest.rawText;
        languageCode = languageCode ?? latest.languageCode;
      }
      if (!transcriptText) {
        throw new HttpError(409, 'Transcript required before extraction', 'TRANSCRIPT_REQUIRED');
      }
      const extracted = await extractionService.extractAndNormalize({
        encounterId,
        transcriptText,
        languageCode,
      });
      return { ...extracted, isCandidateOnly: true as const };
    }

    if (!transcriptText) {
      throw new HttpError(400, 'transcript is required', 'VALIDATION_ERROR');
    }

    const ieRes = await ieAdapter.extract({ transcriptText, languageCode });
    const normRes = await normalizerAdapter.normalize({ entities: ieRes.entities });
    return {
      entities: ieRes.entities,
      candidates: normRes.candidates.map((c) => ({ ...c, isCandidateOnly: true as const })),
      isCandidateOnly: true as const,
    };
  };

  router.post(
    '/api/v1/encounters/:encounterId/extract',
    authMw.requireAuth,
    authMw.requireRole('doctor', 'clinic_admin'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const result = await handleExtract(req, req.params.encounterId);
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/api/v1/ie/extract',
    authMw.requireAuth,
    authMw.requireRole('doctor', 'clinic_admin'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const result = await handleExtract(req);
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  // Encounter-scoped and standalone deterministic evidence verification
  const handleVerify = async (
    req: AuthenticatedRequest,
    encounterId?: string
  ) => {
    const body = parseBody(VerifyRequestSchema, req.body);
    let transcriptId: string | null = body.transcriptId ?? null;
    let patientContext = body.patientInfo || {};

    if (encounterId) {
      const encounter = await authorizeEncounter(store, encounterId, req.auth!);
      const patient = await store.getPatient(encounter.patientId);
      if (patient) {
        // Hydrate authoritative persisted patient context server-side, filling gaps only from request payload
        patientContext = {
          id: patient.id,
          name: patient.fullName || patientContext.name,
          age: patient.dobOrAge || patientContext.age,
          sex: patient.sex ?? patientContext.sex,
          medicalHistory: patient.medicalHistory ?? patientContext.medicalHistory,
          currentMedications: patient.currentMedications ?? patientContext.currentMedications,
          knownAllergies: patient.knownAllergies ?? patientContext.knownAllergies,
          encounterType: encounter.encounterType || patientContext.encounterType,
        };
      }
      if (!transcriptId) {
        const transcripts = await store.listTranscripts(encounterId);
        transcriptId = transcripts[0]?.id ?? null;
      }
    }

    const verified = await verificationService.verifyDraft({
      encounterId: encounterId || 'standalone',
      transcriptId,
      transcriptText: body.transcript,
      soapNote: body.soapNote,
      patientContext,
    });

    return {
      evidenceSpans: verified.evidenceSpans.map(toFrontendEvidenceSpan),
      rawEvidenceSpans: verified.evidenceSpans,
      safetyAlerts: verified.safetyAlerts,
      summary: verified.verificationSummary,
    };
  };

  router.post(
    '/api/v1/encounters/:encounterId/verify',
    authMw.requireAuth,
    authMw.requireRole('doctor', 'clinic_admin'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const result = await handleVerify(req, req.params.encounterId);
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/api/v1/verify',
    authMw.requireAuth,
    authMw.requireRole('doctor', 'clinic_admin'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const result = await handleVerify(req);
        res.json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  // Authenticated standalone SOAP draft generation (never auto-approved)
  router.post(
    '/api/v1/soap/draft',
    authMw.requireAuth,
    authMw.requireRole('doctor'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const body = parseBody(StandaloneDraftRequestSchema, req.body);
        if (body.audioBase64) {
          assertAudioBase64WithinLimit(body.audioBase64, config.maxAudioBytes);
        }
        const useQwen =
          body.provider === 'qwen' ||
          (body.provider === 'auto' && Boolean(config.inferenceBaseUrl));

        let generated: {
          soapNote: SOAPNotePayload;
          modelId: string;
          promptVersion: string;
        };

        if (useQwen) {
          if (!config.inferenceBaseUrl) {
            throw new HttpError(503, 'Qwen inference endpoint is not configured', 'MODEL_UNAVAILABLE');
          }
          let transcriptText = body.transcript || '';
          if (!transcriptText.trim() && body.audioBase64) {
            const asr = await asrAdapter.transcribe({
              audioBase64: body.audioBase64,
              mimeType: body.audioMimeType || 'audio/webm',
            });
            transcriptText = asr.rawText;
          }
          generated = await qwenAdapter.generateDraft({
            patientContext: body.patientInfo || {},
            transcriptText,
          });
        } else {
          if (!geminiAdapter.isConfigured()) {
            throw new HttpError(
              503,
              'No SOAP generation provider is configured (set GEMINI_API_KEY or INFERENCE_BASE_URL)',
              'MODEL_UNAVAILABLE'
            );
          }
          generated = await geminiAdapter.generateDraft({
            patientContext: body.patientInfo || {},
            transcriptText: body.transcript || '',
            audioBase64: body.audioBase64,
            audioMimeType: body.audioMimeType,
          });
        }

        const deterministicAlerts = runDeterministicSafetyEngine(
          generated.soapNote.plan.prescriptions,
          body.patientInfo || {}
        );
        const existingAlerts = generated.soapNote.safety_alerts || [];
        const mergedAlerts = [
          ...existingAlerts,
          ...deterministicAlerts.map((a) => ({
            type: a.alertType,
            severity: a.severity,
            message: a.message,
          })),
        ];

        const verified = body.transcript?.trim()
          ? await verificationService.verifyDraft({
              encounterId: 'standalone',
              transcriptId: null,
              transcriptText: body.transcript,
              soapNote: generated.soapNote,
              patientContext: body.patientInfo || {},
            })
          : null;

        const draftPayload = {
          ...generated.soapNote,
          safety_alerts: mergedAlerts,
          workflow_status: 'draft' as const,
          version: 1,
          evidence_spans: verified
            ? verified.evidenceSpans.map(toFrontendEvidenceSpan)
            : undefined,
        };

        res.status(200).json({
          soapNote: draftPayload,
          version: 1,
          workflow_status: 'draft',
          modelId: generated.modelId,
          evidenceSpans: draftPayload.evidence_spans,
        });
      } catch (err) {
        next(err);
      }
    }
  );

  // Create a new unapproved draft version for an encounter (POST /versions)
  router.post(
    '/api/v1/encounters/:encounterId/versions',
    authMw.requireAuth,
    authMw.requireRole('doctor'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const encounter = await authorizeEncounter(store, req.params.encounterId, req.auth!);
        const body = parseBody(SaveVersionSchema, req.body);
        const existingVersions = await store.listNoteVersions(encounter.id);

        if (existingVersions.length > 0) {
          const spawned = await approvalsService.createNewDraftFromVersion(
            encounter.id,
            existingVersions[0].id,
            { soapNote: body.soapNote },
            req.auth!,
            req.ip
          );
          res.status(201).json(spawned);
          return;
        }

        const transcripts = await store.listTranscripts(encounter.id);
        const latestTranscript = transcripts[0] ?? null;
        const patient = await store.getPatient(encounter.patientId);
        const safetyAlerts = runDeterministicSafetyEngine(
          body.soapNote.plan.prescriptions,
          {
            name: patient?.fullName,
            age: patient?.dobOrAge,
            sex: patient?.sex ?? undefined,
            medicalHistory: patient?.medicalHistory ?? undefined,
            currentMedications: patient?.currentMedications ?? undefined,
            knownAllergies: patient?.knownAllergies ?? undefined,
          }
        );

        const contentSha256 = computeSoapContentHash(body.soapNote);
        const saved = await store.createDraftVersion({
          encounterId: encounter.id,
          transcriptId: latestTranscript?.id ?? null,
          soapPayload: body.soapNote,
          contentSha256,
          createdBy: req.auth!.sub,
          parentVersionId: null,
          evidenceSpans: [],
          safetyAlerts,
          billingSuggestions: [],
        });

        await auditService.log({
          clinicId: encounter.clinicId,
          actorUserId: req.auth!.sub,
          actorRole: req.auth!.role,
          action: 'note.version_created',
          resourceType: 'soap_note_version',
          resourceId: saved.version.id,
          metadata: {
            encounterId: encounter.id,
            versionNumber: saved.version.versionNumber,
            contentSha256,
          },
          clientIp: req.ip,
        });

        res.status(201).json(saved.version);
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
