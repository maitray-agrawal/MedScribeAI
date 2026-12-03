import { Router } from 'express';
import { PipelineOrchestrator } from '../../adapters/pipelineOrchestrator';
import { AuthenticatedRequest, createAuthMiddleware } from '../../middleware/auth';
import { TranscriptionService } from '../../services/transcriptionService';
import { V1DraftService } from '../../services/v1DraftService';
import {
  AudioUploadUrlRequestSchema,
  GenerateDraftRequestSchema,
  TranscribeRequestSchema,
  V1CreateDraftRequestSchema,
} from '../../types/api';
import { parseBody } from '../validate';
import { detectScriptLabel } from '../../utils/audio';

export function createPipelineRouter(
  transcriptionService: TranscriptionService,
  orchestrator: PipelineOrchestrator,
  v1DraftService: V1DraftService,
  authMw: ReturnType<typeof createAuthMiddleware>
): Router {
  const router = Router();

  router.post(
    '/api/v1/encounters/:encounterId/audio/upload-url',
    authMw.requireAuth,
    authMw.requireRole('clinic_admin', 'doctor', 'receptionist'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const body = parseBody(AudioUploadUrlRequestSchema, req.body);
        const result = await transcriptionService.issueUploadUrl(
          req.params.encounterId,
          body,
          req.auth!,
          req.ip
        );
        res.status(201).json(result);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/api/v1/encounters/:encounterId/transcribe',
    authMw.requireAuth,
    authMw.requireRole('clinic_admin', 'doctor', 'receptionist'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const body = parseBody(TranscribeRequestSchema, req.body);
        const transcript = await transcriptionService.createTranscript(
          req.params.encounterId,
          {
            ...body,
            languageHint: body.languageHint ?? body.language,
          },
          req.auth!,
          req.ip
        );
        res.status(201).json({
          ...transcript,
          rawTranscript: transcript.rawText,
          normalizedText: transcript.postprocessedText ?? transcript.rawText,
          language: transcript.languageCode ?? body.languageHint ?? body.language ?? 'en',
          script: detectScriptLabel(transcript.rawText),
          uncertainSpans: [],
          warnings: [],
          manualReviewRequired: transcript.sourceType === 'asr',
          source: transcript.sourceType === 'manual' ? 'manual' : 'audio',
        });
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/api/v1/encounters/:encounterId/draft',
    authMw.requireAuth,
    authMw.requireRole('doctor'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const body = parseBody(V1CreateDraftRequestSchema, req.body || {});
        const draftResult = await v1DraftService.createGroundedDraft(
          req.params.encounterId,
          body,
          req.auth!,
          req.ip
        );
        res.status(201).json(draftResult);
      } catch (err) {
        next(err);
      }
    }
  );

  router.post(
    '/api/v1/encounters/:encounterId/generate-draft',
    authMw.requireAuth,
    authMw.requireRole('doctor'),
    async (req: AuthenticatedRequest, res, next) => {
      try {
        const body = parseBody(GenerateDraftRequestSchema, req.body || {});
        const draftResult = await orchestrator.generateEncounterDraft(
          req.params.encounterId,
          body,
          req.auth!,
          req.ip
        );
        res.status(201).json(draftResult);
      } catch (err) {
        next(err);
      }
    }
  );

  return router;
}
