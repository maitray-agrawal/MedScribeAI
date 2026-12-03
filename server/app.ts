import express, { Express } from 'express';
import { GeminiSOAPGeneratorAdapter } from './adapters/geminiSoapAdapter';
import { createInferenceAdapters } from './adapters/httpInferenceAdapter';
import { PipelineOrchestrator } from './adapters/pipelineOrchestrator';
import {
  ASRAdapter,
  ClinicalIEAdapter,
  ConceptNormalizerAdapter,
  FaithfulnessVerifierAdapter,
  LanguageIdAdapter,
  PostprocessorAdapter,
  SOAPGeneratorAdapter,
} from './adapters/types';
import { loadServerConfig, ServerConfig } from './config/env';
import { createStore } from './db/pool';
import { ClinicalStore } from './db/store';
import { createAuthMiddleware } from './middleware/auth';
import {
  attachRequestId,
  corsAllowlist,
  createRateLimiter,
  sanitizedErrorHandler,
  securityHeaders,
  structuredRequestLogger,
} from './middleware/security';
import { createHealthRouter } from './routes/health';
import { createLegacyMedscribeRouter } from './routes/legacyMedscribe';
import { createApprovalsRouter } from './routes/v1/approvals';
import { createAuditRouter } from './routes/v1/audit';
import { createAuthRouter } from './routes/v1/auth';
import { createClinicsRouter } from './routes/v1/clinics';
import { createCompatRouter } from './routes/v1/compat';
import { createEncountersRouter } from './routes/v1/encounters';
import { createExportsRouter } from './routes/v1/exports';
import { createPatientsRouter } from './routes/v1/patients';
import { createPipelineRouter } from './routes/v1/pipeline';
import { ApprovalsService } from './services/approvalsService';
import { AuditService } from './services/auditService';
import { AuthService } from './services/authService';
import { EncountersService } from './services/encountersService';
import { ExtractionService } from './services/extractionService';
import { FhirExportService } from './services/fhirExportService';
import { PatientsService } from './services/patientsService';
import { SoapDraftingService } from './services/soapDraftingService';
import { TranscriptionService } from './services/transcriptionService';
import { V1DraftGeneratorPort, V1DraftService } from './services/v1DraftService';
import { VerificationService } from './services/verificationService';

export interface AppOverrides {
  config?: Partial<ServerConfig>;
  store?: ClinicalStore;
  geminiAdapter?: GeminiSOAPGeneratorAdapter;
  v1DraftGenerator?: V1DraftGeneratorPort;
  asrAdapter?: ASRAdapter;
  langIdAdapter?: LanguageIdAdapter;
  postprocessorAdapter?: PostprocessorAdapter;
  ieAdapter?: ClinicalIEAdapter;
  normalizerAdapter?: ConceptNormalizerAdapter;
  qwenSoapAdapter?: SOAPGeneratorAdapter;
  verifierAdapter?: FaithfulnessVerifierAdapter;
}

export function createApp(overrides: AppOverrides = {}): {
  app: Express;
  config: ServerConfig;
  store: ClinicalStore;
} {
  const baseConfig = loadServerConfig();
  const config: ServerConfig = { ...baseConfig, ...overrides.config };
  const store = overrides.store || createStore(config);

  const adapters = createInferenceAdapters(config);
  const geminiAdapter =
    overrides.geminiAdapter || new GeminiSOAPGeneratorAdapter(config.geminiApiKey, config.geminiModel);

  const asrAdapter = overrides.asrAdapter || adapters.asr;
  const langIdAdapter = overrides.langIdAdapter || adapters.langId;
  const postprocessorAdapter = overrides.postprocessorAdapter || adapters.postprocessor;
  const ieAdapter = overrides.ieAdapter || adapters.ie;
  const normalizerAdapter = overrides.normalizerAdapter || adapters.normalizer;
  const qwenSoapAdapter =
    (overrides.qwenSoapAdapter as typeof adapters.qwenSoap) || adapters.qwenSoap;
  const verifierAdapter = overrides.verifierAdapter || adapters.verifier;

  const auditService = new AuditService(store);
  const authService = new AuthService(config, store, auditService);
  const patientsService = new PatientsService(store, auditService);
  const encountersService = new EncountersService(store, auditService);
  const transcriptionService = new TranscriptionService(
    config,
    store,
    asrAdapter,
    langIdAdapter,
    postprocessorAdapter,
    auditService
  );
  const extractionService = new ExtractionService(store, ieAdapter, normalizerAdapter);
  const soapDraftingService = new SoapDraftingService(
    config,
    store,
    geminiAdapter,
    qwenSoapAdapter
  );
  const verificationService = new VerificationService(store, verifierAdapter);
  const orchestrator = new PipelineOrchestrator(
    store,
    extractionService,
    soapDraftingService,
    verificationService,
    auditService
  );
  const approvalsService = new ApprovalsService(store, auditService);
  const fhirExportService = new FhirExportService(store, auditService);
  const v1DraftService = new V1DraftService(
    store,
    overrides.v1DraftGenerator || geminiAdapter,
    auditService
  );

  const authMw = createAuthMiddleware(config, store);

  const app = express();
  app.disable('x-powered-by');
  app.use(attachRequestId);
  app.use(structuredRequestLogger);
  app.use(securityHeaders);
  app.use(corsAllowlist(config));
  app.use(createRateLimiter(config.rateLimitMax, config.rateLimitWindowMs));

  // Audio-capable endpoints use stricter bounded audioJsonLimit (default 12mb, down from 50mb)
  const audioJsonParser = express.json({ limit: config.audioJsonLimit });
  app.use('/api/medscribe/generate', audioJsonParser);
  app.use('/api/v1/encounters/:encounterId/transcribe', audioJsonParser);
  app.use('/api/v1/audio/transcribe', audioJsonParser);
  app.use('/api/v1/soap/draft', audioJsonParser);

  // All other JSON endpoints use strict compact limit (default 1mb)
  app.use(express.json({ limit: config.jsonBodyLimit }));

  // Public health & backward-compatible legacy endpoint
  app.use(createHealthRouter(config, store));
  app.use(createLegacyMedscribeRouter(geminiAdapter, config));

  // Versioned /api/v1 clinical platform endpoints
  app.use(createAuthRouter(authService, authMw));
  app.use(createClinicsRouter(store, authService, auditService, authMw));
  app.use(createPatientsRouter(patientsService, authMw));
  app.use(createEncountersRouter(encountersService, authMw));
  app.use(createPipelineRouter(transcriptionService, orchestrator, v1DraftService, authMw));
  app.use(createApprovalsRouter(approvalsService, authMw));
  app.use(createExportsRouter(fhirExportService, authMw));
  app.use(createAuditRouter(auditService, authMw));
  app.use(
    createCompatRouter({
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
      qwenAdapter: qwenSoapAdapter,
      verificationService,
      approvalsService,
      auditService,
    })
  );

  // JSON 404 for unknown /api/* routes (before any SPA static fallback)
  app.use('/api', (req, res) => {
    res.status(404).json({
      error: 'API route not found',
      code: 'VALIDATION_ERROR',
      requestId: (req as { requestId?: string }).requestId,
    });
  });

  app.use(sanitizedErrorHandler);

  return { app, config, store };
}
