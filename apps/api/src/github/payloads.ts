import { z } from 'zod';

/**
 * The parts of GitHub's webhook payloads Teevrakarya reads, validated after the signature
 * check. Unknown fields are dropped; anything malformed fails the job instead of being guessed.
 */
export const FULL_NAME_PATTERN = /^[A-Za-z0-9-]{1,100}\/[A-Za-z0-9._-]{1,100}$/;
const sha = z.string().regex(/^[0-9a-f]{40}$/);
const id = z.number().int().positive();

const repository = z.object({
  id,
  full_name: z.string().regex(FULL_NAME_PATTERN),
  private: z.boolean().optional(),
  default_branch: z.string().max(255).optional(),
});

const installation = z.object({ id }).optional();

export const pushPayloadSchema = z.object({
  ref: z.string().max(255),
  before: sha,
  after: sha,
  forced: z.boolean().optional().default(false),
  deleted: z.boolean().optional().default(false),
  repository,
  installation,
  commits: z
    .array(
      z.object({
        id: sha,
        message: z.string(),
        timestamp: z.string(),
        author: z.object({ name: z.string().nullish(), username: z.string().nullish() }).nullish(),
        added: z.array(z.string()).optional(),
        modified: z.array(z.string()).optional(),
        removed: z.array(z.string()).optional(),
      }),
    )
    .max(2_048)
    .default([]),
});
export type PushPayload = z.infer<typeof pushPayloadSchema>;

export const pullRequestPayloadSchema = z.object({
  action: z.string().max(50),
  pull_request: z.object({
    number: z.number().int().positive(),
    title: z.string().max(1_000),
    body: z.string().nullish(),
    state: z.enum(['open', 'closed']),
    draft: z.boolean().optional(),
    merged: z.boolean().nullish(),
    merged_at: z.string().nullish(),
    closed_at: z.string().nullish(),
    updated_at: z.string(),
    base: z.object({ ref: z.string().max(255) }),
    head: z.object({ ref: z.string().max(255) }),
    user: z.object({ login: z.string().max(100) }).nullish(),
  }),
  repository,
  installation,
});
export type PullRequestPayload = z.infer<typeof pullRequestPayloadSchema>;

export const installationPayloadSchema = z.object({
  action: z.string().max(50),
  installation: z.object({ id }),
});

export const installationReposPayloadSchema = z.object({
  action: z.string().max(50),
  installation: z.object({ id }),
  repositories_removed: z.array(z.object({ id })).default([]),
});

export const repositoryPayloadSchema = z.object({
  action: z.string().max(50),
  repository,
  installation,
});

/** Events Teevrakarya processes; others are acknowledged and ignored. */
export const HANDLED_EVENTS = new Set([
  'ping',
  'push',
  'pull_request',
  'installation',
  'installation_repositories',
  'repository',
]);

/** Routing details recorded with each delivery (read before processing, never trusted alone). */
export function deliverySummary(payload: unknown): {
  action: string | null;
  installationId: number | null;
  githubRepoId: number | null;
} {
  const value = (typeof payload === 'object' && payload !== null ? payload : {}) as {
    action?: unknown;
    installation?: { id?: unknown };
    repository?: { id?: unknown };
  };
  return {
    action: typeof value.action === 'string' ? value.action.slice(0, 50) : null,
    installationId: typeof value.installation?.id === 'number' ? value.installation.id : null,
    githubRepoId: typeof value.repository?.id === 'number' ? value.repository.id : null,
  };
}
