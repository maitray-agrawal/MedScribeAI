import { Router } from 'express';
import { GeminiSOAPGeneratorAdapter } from '../adapters/geminiSoapAdapter';
import { LegacyGenerateRequestSchema } from '../types/api';

export function createLegacyMedscribeRouter(geminiAdapter: GeminiSOAPGeneratorAdapter): Router {
  const router = Router();

  // Preserved response shape for backward compatibility with frontend
  router.post('/api/medscribe/generate', async (req, res) => {
    const parsed = LegacyGenerateRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Either consultation transcript text or audio input is required.',
      });
    }

    try {
      const { patientInfo, transcript, audioBase64, audioMimeType } = parsed.data;
      const result = await geminiAdapter.generateDraft({
        patientContext: patientInfo || {},
        transcriptText: transcript || '',
        audioBase64,
        audioMimeType,
      });
      return res.json(result.soapNote);
    } catch (err: unknown) {
      const code = (err as { code?: string })?.code || 'GENERATION_FAILED';
      // Never log PHI, transcripts, audio, or credentials
      console.error(`[LegacyGenerate] failed code=${code}`);
      return res.status(500).json({
        error: 'Failed to generate SOAP note from clinical transcript.',
        code,
      });
    }
  });

  return router;
}
