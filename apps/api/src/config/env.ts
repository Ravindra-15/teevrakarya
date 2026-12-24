import { z } from 'zod';
import { embeddingsEnvShape } from './assistant-env';
import { checkGithubEnv, githubEnvShape } from './github-env';
import { checkIntakeEnv, storageEnvShape } from './intake-env';

const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    MONGODB_URI: z.string().min(1, { error: 'MONGODB_URI is required' }),
    /** Base URL of the web app, used to build links in emails. */
    WEB_URL: z.url().default('http://localhost:5173'),
    /** Comma-separated list of origins allowed to call the API from a browser. */
    CORS_ORIGINS: z
      .string()
      .default('http://localhost:5173')
      .transform((value) =>
        value
          .split(',')
          .map((origin) => origin.trim())
          .filter(Boolean),
      ),
    JWT_ACCESS_SECRET: z
      .string()
      .min(32, { error: 'JWT_ACCESS_SECRET must be at least 32 characters' }),
    ACCESS_TOKEN_TTL_MINUTES: z.coerce.number().int().min(1).max(60).default(15),
    REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(30).default(14),
    SESSION_MAX_AGE_DAYS: z.coerce.number().int().min(1).max(90).default(30),
    /** Defaults to true in production. Browsers allow Secure cookies on http://localhost too. */
    COOKIE_SECURE: booleanString.optional(),
    /** Number of proxies in front of the API (Render = 1, Vercel rewrite + Render = 2). */
    TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
    QUEUE_DRIVER: z.enum(['agenda', 'bullmq', 'memory']).default('agenda'),
    REDIS_URL: z.string().default('redis://127.0.0.1:6379'),
    GOOGLE_CLIENT_ID: z.string().optional(),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    RATE_LIMIT_GLOBAL: z.coerce.number().int().positive().default(600),
    RATE_LIMIT_AUTH: z.coerce.number().int().positive().default(20),
    RATE_LIMIT_REFRESH: z.coerce.number().int().positive().default(120),
    RATE_LIMIT_EMAIL: z.coerce.number().int().positive().default(20),
    RATE_LIMIT_WRITE: z.coerce.number().int().positive().default(300),
    /** Feedback batches with screenshots, per user per hour. */
    RATE_LIMIT_UPLOAD: z.coerce.number().int().positive().default(30),
    /** Feedback batches per project per hour: each one may call the AI provider. */
    AI_FEEDBACK_PER_HOUR: z.coerce.number().int().min(1).max(1_000).default(20),
    /** GitHub webhook deliveries per IP per 15 minutes. */
    RATE_LIMIT_WEBHOOK: z.coerce.number().int().positive().default(2000),
    /** Assistant questions and reports per user per hour. */
    RATE_LIMIT_ASSISTANT: z.coerce.number().int().positive().default(40),
    /** Assistant answers per project per hour: each one may call the AI provider. */
    AI_ASK_PER_HOUR: z.coerce.number().int().min(1).max(10_000).default(100),
    /** Calls per personal access token (MCP server) per 15 minutes. */
    RATE_LIMIT_MCP: z.coerce.number().int().positive().default(300),
    ...storageEnvShape,
    ...githubEnvShape,
    ...embeddingsEnvShape,
  })
  .transform((env) => ({
    ...env,
    COOKIE_SECURE: env.COOKIE_SECURE ?? env.NODE_ENV === 'production',
  }))
  .superRefine((env, ctx) => {
    checkIntakeEnv(env, ctx);
    checkGithubEnv(env, ctx);
    if (env.NODE_ENV !== 'production') return;
    if (!env.COOKIE_SECURE) {
      ctx.addIssue({
        code: 'custom',
        message: 'COOKIE_SECURE must be true in production',
        path: ['COOKIE_SECURE'],
      });
    }
    if (env.QUEUE_DRIVER === 'memory') {
      ctx.addIssue({
        code: 'custom',
        message: 'The memory queue is for tests only',
        path: ['QUEUE_DRIVER'],
      });
    }
    if (/change-me|example/i.test(env.JWT_ACCESS_SECRET)) {
      ctx.addIssue({
        code: 'custom',
        message: 'Set a real JWT_ACCESS_SECRET',
        path: ['JWT_ACCESS_SECRET'],
      });
    }
  });

export type Env = z.output<typeof envSchema>;

/** Validates settings. Empty values count as unset, so `GOOGLE_CLIENT_ID=` simply disables Google. */
export function parseEnv(source: Record<string, string | undefined>): Env {
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined && value !== ''),
  );
  const result = envSchema.safeParse(cleaned);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid API settings:\n${problems}\nSee .env.example for every variable.`);
  }
  return result.data;
}

export function loadEnv(): Env {
  return parseEnv(process.env);
}
