import crypto from 'node:crypto';
import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import { config } from './config/env.js';
import { logger } from './utils/logger.js';
import { apiLimiter } from './middlewares/rateLimiters.js';
import { serveUploads } from './middlewares/serveUploads.js';
import { sequelize } from './models/index.js';
import { errorHandler, notFoundHandler } from './middlewares/errorHandler.js';
import webhookRoutes from './routes/webhookRoutes.js';
import apiRoutes from './routes/index.js';

export function createApp() {
  const app = express();

  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);

  // JSON API: helmet defaults (HSTS, nosniff, frameguard, strict CSP). /uploads sets its
  // own Cross-Origin-Resource-Policy so the panel on another origin can embed media.
  app.use(helmet());
  app.use(cors({ origin: config.clientUrls, credentials: true }));
  app.use(
    pinoHttp({
      logger,
      // Nginx sets X-Request-Id; reuse it so proxy and app log lines can be joined
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const reqId = typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : crypto.randomUUID();
        res.setHeader('X-Request-Id', reqId);
        return reqId;
      },
      autoLogging: { ignore: (req) => req.url.startsWith('/uploads') || req.url.startsWith('/health') },
      customLogLevel: (_req, res, err) => (err || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info'),
      customProps: (req) => (req.user ? { userId: req.user.id } : {}),
      serializers: {
        // Query strings are dropped: webhook verification puts hub.verify_token there
        req: (req) => ({ id: req.id, method: req.method, url: req.url.split('?')[0], ip: req.raw?.ip ?? req.remoteAddress }),
        res: (res) => ({ statusCode: res.statusCode }),
      },
    }),
  );

  // Webhook must be mounted BEFORE express.json() so it receives the raw body
  app.use('/webhook', webhookRoutes);

  app.use(express.json({ limit: '1mb' }));
  app.use(express.urlencoded({ extended: false }));
  app.use(cookieParser());

  // Media files. Names are random UUIDs; Messenger/Instagram must be able to fetch
  // outgoing attachments from here without auth. See serveUploads for the safety headers.
  app.use('/uploads', serveUploads);

  // Liveness + database check, for PM2/uptime monitors. 503 when MySQL is unreachable.
  app.get('/health', async (_req, res) => {
    try {
      await Promise.race([sequelize.query('SELECT 1'), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 3000))]);
      res.json({ status: 'ok', db: 'ok', uptime: Math.round(process.uptime()), time: new Date().toISOString() });
    } catch {
      res.status(503).json({ status: 'degraded', db: 'unreachable', time: new Date().toISOString() });
    }
  });
  app.use('/api', apiLimiter, apiRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
