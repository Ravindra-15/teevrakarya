import { AI_PROVIDERS } from '@teevrakarya/shared';
import { z } from 'zod';

/**
 * Settings shared by the API and the worker for feedback intake. Both read the same `.env`,
 * so the combined process (Render) and separate processes (local) agree.
 */

const booleanString = z
  .enum(['true', 'false', '1', '0'])
  .transform((value) => value === 'true' || value === '1');

/** Where screenshots are kept. Never on the API's disk. */
export const storageEnvShape = {
  /** database: MongoDB (local and small deployments); cloudinary: Cloudinary's free tier. */
  FILE_STORAGE: z.enum(['database', 'cloudinary']).default('database'),
  /** cloudinary://<api_key>:<api_secret>@<cloud_name> (from the Cloudinary dashboard). */
  CLOUDINARY_URL: z
    .string()
    .regex(/^cloudinary:\/\/[^:\s]+:[^@\s]+@[\w-]+$/, {
      error: 'Use cloudinary://<api_key>:<api_secret>@<cloud_name>',
    })
    .optional(),
};

/** Text AI for splitting feedback into requests. Off ("none") unless configured. */
export const aiEnvShape = {
  AI_PROVIDER: z.enum(AI_PROVIDERS).default('none'),
  /** Optional model override; each provider has a sensible free default. */
  AI_MODEL: z.string().max(100).optional(),
  OLLAMA_URL: z.url().default('http://127.0.0.1:11434'),
  GROQ_API_KEY: z.string().optional(),
  GEMINI_API_KEY: z.string().optional(),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(45_000),
  /** Screenshot text recognition (Tesseract.js, runs locally in the worker). */
  OCR_ENABLED: booleanString.default(true),
};

interface IntakeEnvValues {
  FILE_STORAGE?: 'database' | 'cloudinary';
  CLOUDINARY_URL?: string;
  AI_PROVIDER?: (typeof AI_PROVIDERS)[number];
  GROQ_API_KEY?: string;
  GEMINI_API_KEY?: string;
}

/** Cross-field checks for the settings above. */
export function checkIntakeEnv(env: IntakeEnvValues, ctx: z.RefinementCtx): void {
  if (env.FILE_STORAGE === 'cloudinary' && !env.CLOUDINARY_URL) {
    ctx.addIssue({
      code: 'custom',
      message: 'FILE_STORAGE=cloudinary needs CLOUDINARY_URL',
      path: ['CLOUDINARY_URL'],
    });
  }
  if (env.AI_PROVIDER === 'groq' && !env.GROQ_API_KEY) {
    ctx.addIssue({
      code: 'custom',
      message: 'AI_PROVIDER=groq needs GROQ_API_KEY',
      path: ['GROQ_API_KEY'],
    });
  }
  if (env.AI_PROVIDER === 'gemini' && !env.GEMINI_API_KEY) {
    ctx.addIssue({
      code: 'custom',
      message: 'AI_PROVIDER=gemini needs GEMINI_API_KEY',
      path: ['GEMINI_API_KEY'],
    });
  }
}

export interface StorageEnv {
  FILE_STORAGE: 'database' | 'cloudinary';
  CLOUDINARY_URL?: string;
}

export interface AiEnv {
  AI_PROVIDER: (typeof AI_PROVIDERS)[number];
  AI_MODEL?: string;
  OLLAMA_URL: string;
  GROQ_API_KEY?: string;
  GEMINI_API_KEY?: string;
  AI_TIMEOUT_MS: number;
  OCR_ENABLED: boolean;
}
