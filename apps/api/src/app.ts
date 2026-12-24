import { randomUUID } from 'node:crypto';
import cookieParser from 'cookie-parser';
import cors from 'cors';
import express, { type Express } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import './models';
import { createGithubWebhookHandler } from './github/webhook';
import { createAuthMiddleware } from './middleware/auth';
import { createErrorHandler, notFoundHandler } from './middleware/error';
import { createRateLimiters } from './middleware/rate-limit';
import { createApiRouter } from './routes';
import { createServices } from './services';
import type { AppDeps } from './services/types';

export function createApp(deps: AppDeps): Express {
  const { env, logger } = deps;
  const app = express();

  // Needed behind Render / Vercel so rate limits see the real client IP.
  app.set('trust proxy', env.TRUST_PROXY);
  app.disable('x-powered-by');

  app.use(
    pinoHttp({
      logger,
      genReqId: (_req, res) => {
        const id = randomUUID();
        res.setHeader('X-Request-Id', id);
        return id;
      },
      customLogLevel: (_req, res, error) => {
        if (error || res.statusCode >= 500) return 'error';
        if (res.statusCode >= 400) return 'warn';
        return 'info';
      },
      autoLogging: { ignore: (req) => req.url === '/healthz' },
      serializers: {
        req: (req: { id: unknown; method: string; url: string }) => ({
          id: req.id,
          method: req.method,
          url: req.url,
        }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    }),
  );

  app.use(helmet());
  app.use(
    cors({
      origin: (origin, callback) => callback(null, !origin || env.CORS_ORIGINS.includes(origin)),
      credentials: true,
      methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE'],
      allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
      exposedHeaders: ['X-Request-Id', 'Retry-After', 'RateLimit', 'RateLimit-Policy'],
      maxAge: 600,
    }),
  );
  const limiters = createRateLimiters(env);

  // GitHub webhooks need the exact bytes GitHub signed, so they are read raw, before the JSON parser.
  app.post(
    '/api/v1/webhooks/github',
    limiters.webhook,
    express.raw({ type: 'application/json', limit: '5mb' }),
    createGithubWebhookHandler({
      secret: env.GITHUB_WEBHOOK_SECRET ?? null,
      queue: deps.queue,
      logger,
    }),
  );

  app.use(express.json({ limit: '100kb' }));
  app.use(cookieParser());

  // API responses contain personal data: never cache them.
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    next();
  });

  app.get('/healthz', (_req, res) => {
    res.json({ status: 'ok' });
  });

  const services = createServices(deps);
  const auth = createAuthMiddleware({
    env,
    sessions: services.sessions,
    mcpTokens: services.mcpTokens,
    logger,
  });
  app.use(
    '/api/v1',
    limiters.global,
    limiters.mcp,
    createApiRouter({ services, env, limiters, auth }),
  );

  app.use(notFoundHandler);
  app.use(createErrorHandler(logger));
  return app;
}
