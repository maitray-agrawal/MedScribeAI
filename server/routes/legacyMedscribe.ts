import { Router } from 'express';
import { GeminiSOAPGeneratorAdapter } from '../adapters/geminiSoapAdapter';
import { ServerConfig } from '../config/env';
import { HttpError, RequestWithMeta } from '../middleware/security';
import { LegacyGenerateRequestSchema } from '../types/api';
import { SOAPNoteSchema } from '../types/clinical';

export function createLegacyMedscribeRouter(
  geminiAdapter: GeminiSOAPGeneratorAdapter,
  config: ServerConfig
): Router {
  const router = Router();

  // Preserved response shape for backward compatibility with frontend
  router.post('/api/medscribe/generate', async (req: RequestWithMeta, res, next) => {
    const parsed = LegacyGenerateRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Either consultation transcript text or audio input is required.',
        code: 'VALIDATION_ERROR',
        requestId: req.requestId,
      });
      return;
    }

    const { patientInfo, transcript, audioBase64, audioMimeType } = parsed.data;
    if (audioBase64) {
      const approxBytes = Math.ceil((audioBase64.length * 3) / 4);
      if (approxBytes > config.maxAudioBytes) {
        res.status(413).json({
          error: 'Uploaded audio exceeds the allowed size limit.',
          code: 'VALIDATION_ERROR',
          requestId: req.requestId,
        });
        return;
      }
    }

    try {
      const result = await geminiAdapter.generateDraft({
        patientContext: patientInfo || {},
        transcriptText: transcript || '',
        audioBase64,
        audioMimeType,
      });
      const validated = SOAPNoteSchema.safeParse(result.soapNote);
      if (!validated.success) {
        next(
          new HttpError(
            502,
            'AI model output failed clinical schema validation.',
            'MODEL_UNAVAILABLE'
          )
        );
        return;
      }
      res.json(validated.data);
    } catch (err: unknown) {
      if (err instanceof HttpError) {
        next(err);
        return;
      }
      console.error(
        JSON.stringify({
          level: 'error',
          event: 'legacy_generate_failed',
          requestId: req.requestId || null,
          code: 'MODEL_UNAVAILABLE',
        })
      );
      next(
        new HttpError(
          502,
          'Failed to generate SOAP note from clinical transcript.',
          'MODEL_UNAVAILABLE'
        )
      );
    }
  });

  return router;
}
