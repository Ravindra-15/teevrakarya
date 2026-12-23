import type { Request } from 'express';
import { ipKeyGenerator, rateLimit, type Options } from 'express-rate-limit';
import type { Env } from '../config/env';
import { AppError } from '../lib/errors';

const FIFTEEN_MINUTES = 15 * 60 * 1000;
const ONE_HOUR = 60 * 60 * 1000;

function limiter(windowMs: number, limit: number, keyGenerator?: Options['keyGenerator']) {
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    ...(keyGenerator ? { keyGenerator } : {}),
    handler: (_req, res, next) => {
      const retryAfter = Number(res.getHeader('Retry-After')) || Math.ceil(windowMs / 1000);
      next(
        new AppError(
          429,
          'RATE_LIMITED',
          'Too many requests. Please wait a moment and try again.',
          {
            retryAfterSeconds: retryAfter,
          },
        ),
      );
    },
  });
}

/** Per signed-in user when possible, otherwise per IP (IPv6 grouped by /56 subnet). */
const userOrIp = (req: Request) => req.auth?.userId ?? ipKeyGenerator(req.ip ?? 'unknown');

export function createRateLimiters(env: Env) {
  return {
    /** Every API route. */
    global: limiter(FIFTEEN_MINUTES, env.RATE_LIMIT_GLOBAL),
    /** Sign-up, sign-in, Google, password reset, invite sign-up. */
    auth: limiter(FIFTEEN_MINUTES, env.RATE_LIMIT_AUTH),
    refresh: limiter(FIFTEEN_MINUTES, env.RATE_LIMIT_REFRESH),
    /** Anything that sends an email (invites, verification resends). */
    email: limiter(ONE_HOUR, env.RATE_LIMIT_EMAIL, userOrIp),
    /** Creating requests, moving cards and posting comments, per user. */
    write: limiter(FIFTEEN_MINUTES, env.RATE_LIMIT_WRITE, userOrIp),
    /** GitHub webhook deliveries, per IP (GitHub sends bursts after big pushes). */
    webhook: limiter(FIFTEEN_MINUTES, env.RATE_LIMIT_WEBHOOK),
    /** Assistant questions and daily reports, per user. */
    assistant: limiter(ONE_HOUR, env.RATE_LIMIT_ASSISTANT, userOrIp),
    /** Sending feedback with screenshots, per user. */
    upload: limiter(ONE_HOUR, env.RATE_LIMIT_UPLOAD, userOrIp),
  };
}

export type RateLimiters = ReturnType<typeof createRateLimiters>;
