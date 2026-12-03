import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { createApp } from './server/app';

export { createApp };

async function startServer() {
  const { app, config } = createApp();

  if (config.nodeEnv !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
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

  app.listen(config.port, '0.0.0.0', () => {
    console.log(`MedScribeAI API running on http://0.0.0.0:${config.port} (env=${config.nodeEnv})`);
  });
}

const isTestEnv = process.env.VITEST === 'true' || process.env.NODE_ENV === 'test';
if (!isTestEnv) {
  startServer().catch((err) => {
    console.error('Failed to start server:', err instanceof Error ? err.message : 'startup error');
    process.exit(1);
  });
}
