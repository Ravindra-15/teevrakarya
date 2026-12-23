import { workerEmbeddingsEnvShape } from '@teevrakarya/api/assistant-env';
import { checkGithubEnv, githubEnvShape } from '@teevrakarya/api/github-env';
import { aiEnvShape, checkIntakeEnv, storageEnvShape } from '@teevrakarya/api/intake-env';
import { z } from 'zod';

const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

const workerEnvSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    MONGODB_URI: z.string().min(1, { error: 'MONGODB_URI is required' }),
    QUEUE_DRIVER: z.enum(['agenda', 'bullmq', 'memory']).default('agenda'),
    REDIS_URL: z.string().default('redis://127.0.0.1:6379'),
    WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(50).default(5),
    /**
     * console: print emails in the terminal (development)
     * file:    write emails as JSON files to OUTBOX_DIR (development, e2e tests)
     * smtp:    any SMTP server, e.g. Gmail with an app password
     * resend:  Resend's free tier
     */
    EMAIL_PROVIDER: z.enum(['console', 'file', 'smtp', 'resend']).default('console'),
    EMAIL_FROM: z.string().default('Teevrakarya <no-reply@teevrakarya.local>'),
    SMTP_HOST: z.string().optional(),
    SMTP_PORT: z.coerce.number().int().positive().default(465),
    SMTP_SECURE: booleanString.default(true),
    SMTP_USER: z.string().optional(),
    SMTP_PASS: z.string().optional(),
    RESEND_API_KEY: z.string().optional(),
    OUTBOX_DIR: z.string().default('.data/outbox'),
    /** Base URL of the web app, for links in notification emails sent by jobs. */
    WEB_URL: z.url().default('http://localhost:5173'),
    ...storageEnvShape,
    ...aiEnvShape,
    ...githubEnvShape,
    ...workerEmbeddingsEnvShape,
  })
  .superRefine((env, ctx) => {
    checkIntakeEnv(env, ctx);
    checkGithubEnv(env, ctx);
    if (env.EMAIL_PROVIDER === 'smtp' && (!env.SMTP_HOST || !env.SMTP_USER || !env.SMTP_PASS)) {
      ctx.addIssue({
        code: 'custom',
        message: 'SMTP needs SMTP_HOST, SMTP_USER and SMTP_PASS',
        path: ['EMAIL_PROVIDER'],
      });
    }
    if (env.EMAIL_PROVIDER === 'resend' && !env.RESEND_API_KEY) {
      ctx.addIssue({
        code: 'custom',
        message: 'Resend needs RESEND_API_KEY',
        path: ['RESEND_API_KEY'],
      });
    }
    // Console and file providers would print secret links: never in production.
    if (
      env.NODE_ENV === 'production' &&
      (env.EMAIL_PROVIDER === 'console' || env.EMAIL_PROVIDER === 'file')
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'Use smtp or resend in production',
        path: ['EMAIL_PROVIDER'],
      });
    }
    if (env.NODE_ENV === 'production' && env.QUEUE_DRIVER === 'memory') {
      ctx.addIssue({
        code: 'custom',
        message: 'The memory queue is for tests only',
        path: ['QUEUE_DRIVER'],
      });
    }
  });

export type WorkerEnv = z.output<typeof workerEnvSchema>;

export function parseWorkerEnv(source: Record<string, string | undefined>): WorkerEnv {
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined && value !== ''),
  );
  const result = workerEnvSchema.safeParse(cleaned);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join('.') || 'env'}: ${issue.message}`)
      .join('\n');
    throw new Error(`Invalid worker settings:\n${problems}\nSee .env.example for every variable.`);
  }
  return result.data;
}

export function loadWorkerEnv(): WorkerEnv {
  return parseWorkerEnv(process.env);
}
