import express, { type Express } from 'express';
import {
  GeminiSoapAdapter,
  GroundedFallbackSoapAdapter,
  RuleBasedClinicalIEAdapter,
  RuleBasedFaithfulnessVerifierAdapter,
  StubOrLocalASRAdapter,
  type ASRAdapter,
  type ClinicalIEAdapter,
  type FaithfulnessVerifierAdapter,
  type SOAPGeneratorAdapter,
} from './adapters/aiAdapters';
import { loadConfig, type AppConfig } from './config';
import { createAuthMiddleware } from './middleware/auth';
import {
  HttpError,
  errorHandler,
  getRequestId,
  notFoundHandler,
  requestIdMiddleware,
} from './middleware/errorHandler';
import type { ClinicalRepository } from './repositories/clinicalRepository';
import { InMemoryClinicalRepository } from './repositories/inMemoryClinicalRepository';
import { createV1Router } from './routes/v1Routes';
import { legacyGenerateRequestSchema } from './validation/schemas';
import { validateBody } from './validation/validateMiddleware';

export interface CreateAppOptions {
  config?: AppConfig;
  repo?: ClinicalRepository;
  asrAdapter?: ASRAdapter;
  ieAdapter?: ClinicalIEAdapter;
  verifierAdapter?: FaithfulnessVerifierAdapter;
  soapAdapter?: SOAPGeneratorAdapter;
  mountNotFound?: boolean;
}

export function createApp(options: CreateAppOptions = {}): {
  app: Express;
  config: AppConfig;
  repo: ClinicalRepository;
} {
  const config = options.config ?? loadConfig();
  const repo = options.repo ?? new InMemoryClinicalRepository();
  const asrAdapter = options.asrAdapter ?? new StubOrLocalASRAdapter();
  const ieAdapter = options.ieAdapter ?? new RuleBasedClinicalIEAdapter();
  const verifierAdapter = options.verifierAdapter ?? new RuleBasedFaithfulnessVerifierAdapter();
  const soapAdapter =
    options.soapAdapter ??
    (config.geminiApiKey
      ? new GeminiSoapAdapter(config.geminiApiKey)
      : new GroundedFallbackSoapAdapter());

  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    next();
  });
  app.use(requestIdMiddleware);
  app.use(express.json({ limit: config.maxAudioBytes }));

  // Preserve backward-compatible healthcheck
  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', app: 'MedScribe Lite' });
  });

  // Preserve backward-compatible legacy endpoint with strict schema validation & sanitized errors
  app.post(
    '/api/medscribe/generate',
    validateBody(legacyGenerateRequestSchema),
    async (req, res, next) => {
      try {
        if (!options.soapAdapter && !config.geminiApiKey) {
          throw new HttpError(
            503,
            'AI_PROVIDER_UNCONFIGURED',
            'GEMINI_API_KEY is not configured on the server.'
          );
        }
        const { patientInfo, transcript, audioBase64, audioMimeType } = req.body;
        const result = await soapAdapter.generate({
          patientInfo: patientInfo || {},
          transcript: transcript || '',
          audioBase64,
          audioMimeType,
        });
        res.json(result.soapNote);
      } catch (err) {
        if (err instanceof HttpError) {
          next(err);
          return;
        }
        console.error(`[legacy-generate][requestId=${getRequestId(req)}]`, err);
        next(
          new HttpError(
            500,
            'SOAP_GENERATION_FAILED',
            'Failed to generate SOAP note from clinical transcript.'
          )
        );
      }
    }
  );

  const requireAuth = createAuthMiddleware(config, repo);
  app.use(
    '/api/v1',
    createV1Router({
      config,
      repo,
      requireAuth,
      asrAdapter,
      ieAdapter,
      verifierAdapter,
      soapAdapter,
    })
  );

  if (options.mountNotFound !== false) {
    app.use('/api', notFoundHandler);
  }
  app.use(errorHandler);

  return { app, config, repo };
}
