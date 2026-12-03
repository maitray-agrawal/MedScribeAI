import { Router } from 'express';
import { ServerConfig } from '../config/env';
import { ClinicalStore } from '../db/store';

export function createHealthRouter(config: ServerConfig, store: ClinicalStore): Router {
  const router = Router();

  // Preserved legacy shape enhanced with version field
  router.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      app: 'MedScribe Lite',
      version: config.appVersion,
    });
  });

  router.get('/api/v1/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'medscribe-api',
      version: config.appVersion,
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/api/v1/ready', async (_req, res) => {
    let dbState: 'connected' | 'memory' | 'error' = 'error';
    try {
      const ok = await store.ping();
      dbState = ok ? (store.mode === 'postgres' ? 'connected' : 'memory') : 'error';
    } catch {
      dbState = 'error';
    }

    const inferenceState = config.inferenceBaseUrl
      ? 'configured'
      : config.geminiApiKey
        ? 'local_fallback'
        : 'unreachable';

    const status = dbState === 'error' ? 'degraded' : 'ready';
    res.status(status === 'ready' ? 200 : 503).json({
      status,
      database: dbState,
      inference: inferenceState,
    });
  });

  return router;
}
