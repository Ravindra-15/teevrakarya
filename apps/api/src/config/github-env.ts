import { z } from 'zod';

/**
 * GitHub App settings, shared by the API and the worker. All six of the app values are needed
 * together; leave them all empty to turn GitHub tracking off (the Code tab says so).
 */
export const githubEnvShape = {
  GITHUB_APP_ID: z
    .string()
    .regex(/^\d{1,12}$/, { error: 'GITHUB_APP_ID is a number' })
    .optional(),
  /** The app's URL name: github.com/apps/<slug>. */
  GITHUB_APP_SLUG: z
    .string()
    .regex(/^[a-z0-9-]{1,100}$/, { error: 'GITHUB_APP_SLUG is the app’s URL name' })
    .optional(),
  /** The app's private key (PEM). Newlines may be written as \n on one line. */
  GITHUB_APP_PRIVATE_KEY: z.string().optional(),
  GITHUB_APP_CLIENT_ID: z.string().max(100).optional(),
  GITHUB_APP_CLIENT_SECRET: z.string().max(200).optional(),
  /** The secret GitHub signs webhook deliveries with (X-Hub-Signature-256). */
  GITHUB_WEBHOOK_SECRET: z.string().optional(),
  GITHUB_API_URL: z.url().default('https://api.github.com'),
  GITHUB_WEB_URL: z.url().default('https://github.com'),
};

const APP_KEYS = [
  'GITHUB_APP_ID',
  'GITHUB_APP_SLUG',
  'GITHUB_APP_PRIVATE_KEY',
  'GITHUB_APP_CLIENT_ID',
  'GITHUB_APP_CLIENT_SECRET',
  'GITHUB_WEBHOOK_SECRET',
] as const;

export interface GithubEnv {
  GITHUB_APP_ID?: string;
  GITHUB_APP_SLUG?: string;
  GITHUB_APP_PRIVATE_KEY?: string;
  GITHUB_APP_CLIENT_ID?: string;
  GITHUB_APP_CLIENT_SECRET?: string;
  GITHUB_WEBHOOK_SECRET?: string;
  GITHUB_API_URL: string;
  GITHUB_WEB_URL: string;
}

export function checkGithubEnv(env: Partial<GithubEnv>, ctx: z.RefinementCtx): void {
  const set = APP_KEYS.filter((key) => env[key]);
  if (set.length > 0 && set.length < APP_KEYS.length) {
    const missing = APP_KEYS.filter((key) => !env[key]);
    ctx.addIssue({
      code: 'custom',
      message: `GitHub needs all of its settings; missing ${missing.join(', ')}`,
      path: [missing[0] ?? 'GITHUB_APP_ID'],
    });
    return;
  }
  if (env.GITHUB_WEBHOOK_SECRET && env.GITHUB_WEBHOOK_SECRET.length < 20) {
    ctx.addIssue({
      code: 'custom',
      message: 'GITHUB_WEBHOOK_SECRET must be at least 20 random characters',
      path: ['GITHUB_WEBHOOK_SECRET'],
    });
  }
  if (env.GITHUB_APP_PRIVATE_KEY && !/PRIVATE KEY/.test(env.GITHUB_APP_PRIVATE_KEY)) {
    ctx.addIssue({
      code: 'custom',
      message: 'GITHUB_APP_PRIVATE_KEY must be the PEM file the app generated',
      path: ['GITHUB_APP_PRIVATE_KEY'],
    });
  }
}

export function githubConfigured(env: Partial<GithubEnv>): boolean {
  return APP_KEYS.every((key) => Boolean(env[key]));
}

/** PEM keys pasted into one-line env vars keep their newlines as "\n". */
export function normalizePrivateKey(key: string): string {
  return key.includes('\\n') ? key.replace(/\\n/g, '\n') : key;
}
