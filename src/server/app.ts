import type { Server } from 'node:http';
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
import { loadConfig, validateProductionConfig, type AppConfig } from './config';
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
import { PostgresClinicalRepository } from './repositories/postgresClinicalRepository';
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
  registerShutdownHooks?: boolean;
}

export interface CreatedAppResult {
  app: Express;
  config: AppConfig;
  repo: ClinicalRepository;
  initialize: () => Promise<void>;
  shutdown: (httpServer?: Server) => Promise<void>;
}

export function resolveRepository(config: AppConfig, explicitRepo?: ClinicalRepository): ClinicalRepository {
  const isProd = config.nodeEnv.trim().toLowerCase() === 'production';

  if (isProd) {
    validateProductionConfig(config);
    if (explicitRepo) {
      if (explicitRepo.storageBackend === 'memory' || explicitRepo instanceof InMemoryClinicalRepository) {
        throw new Error(
          'Production startup blocked: in-memory repository cannot be used in production.'
        );
      }
      return explicitRepo;
    }
    return new PostgresClinicalRepository({ connectionString: config.databaseUrl });
  }

  if (explicitRepo) {
    return explicitRepo;
  }

  if (config.storageMode === 'postgres' && config.databaseUrl) {
    return new PostgresClinicalRepository({ connectionString: config.databaseUrl });
  }

  return new InMemoryClinicalRepository();
}

export function createApp(options: CreateAppOptions = {}): CreatedAppResult {
  const config = options.config ?? loadConfig();
  const repo = resolveRepository(config, options.repo);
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

  let shutdownPromise: Promise<void> | null = null;
  let signalHandlersAttached = false;

  const initialize = async (): Promise<void> => {
    validateProductionConfig(config);
    if (repo.verifyConnection) {
      await repo.verifyConnection();
    }
  };

  const shutdown = async (httpServer?: Server): Promise<void> => {
    if (shutdownPromise) {
      return shutdownPromise;
    }
    shutdownPromise = (async () => {
      if (httpServer) {
        await new Promise<void>((resolve, reject) => {
          httpServer.close((err) => (err ? reject(err) : resolve()));
        });
      }
      if (repo.close) {
        await repo.close();
      }
    })();
    return shutdownPromise;
  };

  if (options.registerShutdownHooks && !signalHandlersAttached) {
    signalHandlersAttached = true;
    const handleSignal = () => {
      void shutdown();
    };
    process.once('SIGINT', handleSignal);
    process.once('SIGTERM', handleSignal);
  }

  return { app, config, repo, initialize, shutdown };
}

export async function createInitializedApp(
  options: CreateAppOptions = {}
): Promise<CreatedAppResult> {
  const created = createApp(options);
  try {
    await created.initialize();
    return created;
  } catch (err) {
    await created.shutdown().catch(() => {});
    throw err;
  }
}
