import { z } from 'zod';
import { objectIdSchema } from './schemas/common';

/**
 * Personal access tokens for the MCP server (Phase 8). Shown once, stored only as a hash,
 * read-only or read-write, optionally limited to some projects, expiring after 30 days.
 */
export const MCP_TOKEN_PREFIX = 'tkp_';
export const MCP_TOKEN_TTL_DAYS = 30;
export const MAX_MCP_TOKENS = 10;
export const MCP_SCOPES = ['read', 'write'] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export const MCP_SCOPE_LABELS: Record<McpScope, string> = {
  read: 'Read only',
  write: 'Read and write',
};

export const MCP_SCOPE_DESCRIPTIONS: Record<McpScope, string> = {
  read: 'Read requests, comments, progress and release notes, and write daily reports.',
  write:
    'Everything read-only allows, plus moving cards, commenting, linking commits and sending notes as feedback (your role still decides).',
};

/** Tokens look like tkp_ followed by 43 base64url characters (32 random bytes). */
export const MCP_TOKEN_PATTERN = /^tkp_[A-Za-z0-9_-]{43}$/;

export const createMcpTokenSchema = z.object({
  name: z
    .string({ error: 'Name the token' })
    .trim()
    .min(3, { error: 'Write at least 3 characters' })
    .max(60, { error: 'Keep the name under 60 characters' }),
  scope: z.enum(MCP_SCOPES, { error: 'Choose what the token may do' }),
  /** Empty or missing: every project you are in. */
  projectIds: z
    .array(objectIdSchema)
    .max(20, { error: 'Choose up to 20 projects' })
    .transform((ids) => [...new Set(ids.map((id) => id.toLowerCase()))])
    .optional(),
});
export type CreateMcpTokenInput = z.infer<typeof createMcpTokenSchema>;

export interface McpTokenDto {
  id: string;
  name: string;
  /** The first characters, to recognise it (the full token is never shown again). */
  hint: string;
  scope: McpScope;
  /** Empty: every project you are in. */
  projects: { id: string; name: string }[];
  createdAt: string;
  expiresAt: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
  status: 'active' | 'expired' | 'revoked';
}

export interface McpTokenCreatedDto {
  /** Shown once. Teevrakarya keeps only a hash. */
  token: string;
  mcpToken: McpTokenDto;
}

export interface McpCallDto {
  method: string;
  path: string;
  status: number;
  at: string;
}
