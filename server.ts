import express from 'express';
import path from 'path';
import { createServer as createViteServer } from 'vite';
import { createApp } from './src/server/app';
import { errorHandler } from './src/server/middleware/errorHandler';

async function startServer() {
  const { app, config } = createApp({ mountNotFound: false });

  if (config.nodeEnv !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.use(errorHandler);

  app.listen(config.port, '0.0.0.0', () => {
    console.log(`MedScribe Lite server running on http://0.0.0.0:${config.port}`);
  });
}

startServer();
