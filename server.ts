import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { createApp } from './server/app';

export { createApp };

async function startServer() {
  const { app, config, store } = createApp();
  let viteServer: Awaited<ReturnType<typeof createViteServer>> | null = null;

  if (config.nodeEnv !== 'production') {
    viteServer = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(viteServer.middlewares);
  } else if (config.serveFrontend) {
    const distPath = path.join(process.cwd(), 'dist');
    const distIndex = path.join(distPath, 'index.html');
    if (fs.existsSync(distIndex)) {
      app.use(express.static(distPath));
      app.get('*', (_req, res) => {
        res.sendFile(distIndex);
      });
    }
  }

  const httpServer = app.listen(config.port, '0.0.0.0', () => {
    console.log(`MedScribeAI API running on http://0.0.0.0:${config.port} (env=${config.nodeEnv})`);
  });

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Received ${signal}; shutting down MedScribeAI API cleanly...`);
    const forceTimer = setTimeout(() => {
      process.exit(1);
    }, 10000);
    forceTimer.unref();

    try {
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
      if (viteServer) {
        await viteServer.close();
      }
      await store.close();
      process.exit(0);
    } catch (err) {
      console.error('Graceful shutdown error:', err instanceof Error ? err.message : 'unknown error');
      process.exit(1);
    }
  };

  process.once('SIGTERM', () => {
    void shutdown('SIGTERM');
  });
  process.once('SIGINT', () => {
    void shutdown('SIGINT');
  });
}

const isTestEnv = process.env.VITEST === 'true' || process.env.NODE_ENV === 'test';
if (!isTestEnv) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err instanceof Error ? err.message : 'startup error');
    process.exit(1);
  });
}
