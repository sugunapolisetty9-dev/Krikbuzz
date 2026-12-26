import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import { config } from './config.js';
import authRoutes from './routes/auth.js';
import matchRoutes from './routes/matches.js';
import { attachWebSocketHub } from './ws/hub.js';
import { pubsub } from './services/pubsub.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CLIENT_DIST = path.resolve(__dirname, '../../client/dist');

export function createApp() {
  const app = express();
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    const isAllowed =
      origin &&
      (origin === 'https://krikbuzz-weld.vercel.app' ||
        origin === 'http://localhost:5173' ||
        /^https:\/\/[a-z0-9-]+\.vercel\.app$/i.test(origin));

    if (isAllowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization');
    }

    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    return next();
  });

  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      status: 'ok',
      instanceId: config.instanceId,
      pubsub: pubsub.redisEnabled ? 'redis' : 'memory',
      timestamp: new Date().toISOString(),
    });
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/matches', matchRoutes);

  if (fs.existsSync(CLIENT_DIST)) {
    app.use(express.static(CLIENT_DIST));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/') || req.path === '/ws') return next();
      return res.sendFile(path.join(CLIENT_DIST, 'index.html'));
    });
  }

  app.use((err, _req, res, _next) => {
    const status = err.status || 500;
    if (status >= 500) {
      console.error('[api] Error:', err);
    }
    res.status(status).json({
      error: status >= 500 ? 'Internal server error' : err.message,
    });
  });

  const httpServer = http.createServer(app);
  const wsHub = attachWebSocketHub(httpServer);

  return { app, httpServer, wsHub };
}
