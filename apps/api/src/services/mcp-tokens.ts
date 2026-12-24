import { createHash, randomBytes } from 'node:crypto';
import {
  MAX_MCP_TOKENS,
  MCP_TOKEN_PATTERN,
  MCP_TOKEN_TTL_DAYS,
  type CreateMcpTokenInput,
  type McpCallDto,
  type McpScope,
  type McpTokenCreatedDto,
  type McpTokenDto,
} from '@teevrakarya/shared';
import { isObjectIdOrHexString, type ClientSession, type Types } from 'mongoose';
import { AppError, badRequest, notFound } from '../lib/errors';
import { McpCall, McpToken, type McpTokenDoc } from '../models/mcp.model';
import { Project } from '../models/project.model';
import { User, type UserDoc } from '../models/user.model';
import { getProjectAccess } from './access';
import { logSecurityEvent, recordAudit } from './audit';
import type { RequestMeta } from './types';

const ID = '[a-f\\d]{24}';
const SEGMENT = '[^/]+';

/**
 * Everything a personal access token may call, and the scope it needs. Anything else (accounts,
 * sessions, tokens, invites, workspaces, settings) is refused, whatever the owner's role.
 * The API's normal permission checks still run on every call.
 */
interface McpRoute {
  method: 'GET' | 'POST';
  pattern: RegExp;
  scope: McpScope;
}

const route = (method: McpRoute['method'], path: string, scope: McpScope = 'read'): McpRoute => ({
  method,
  pattern: new RegExp(`^${path}$`, 'i'),
  scope,
});

export const MCP_ROUTES: readonly McpRoute[] = [
  route('GET', '/me'),
  route('GET', '/projects'),
  route('GET', `/projects/${ID}`),
  route('GET', `/projects/${ID}/members`),
  route('GET', `/projects/${ID}/requests`),
  route('GET', `/projects/${ID}/requests/${SEGMENT}`),
  route('GET', `/projects/${ID}/requests/${SEGMENT}/comments`),
  route('GET', `/projects/${ID}/requests/${SEGMENT}/code`),
  route('GET', `/projects/${ID}/meetings`),
  route('GET', `/projects/${ID}/progress`),
  route('GET', `/projects/${ID}/release-notes`),
  route('GET', `/projects/${ID}/release-notes/${ID}`),
  route('GET', `/projects/${ID}/repositories`),
  route('GET', `/projects/${ID}/feedback/${ID}`),
  route('GET', `/projects/${ID}/assistant/answers/${ID}`),
  // A daily report is private to its author and changes nothing in the project.
  route('POST', `/projects/${ID}/assistant/reports`),
  route('POST', `/projects/${ID}/requests/${SEGMENT}/move`, 'write'),
  route('POST', `/projects/${ID}/requests/${SEGMENT}/comments`, 'write'),
  route('POST', `/projects/${ID}/requests/${SEGMENT}/code`, 'write'),
  route('POST', `/projects/${ID}/feedback`, 'write'),
];

/** The scope a call needs, or null when tokens may not make it at all. */
export function mcpRouteScope(method: string, path: string): McpScope | null {
  const clean = path.length > 1 ? path.replace(/\/+$/, '') : path;
  return (
    MCP_ROUTES.find((route) => route.method === method && route.pattern.test(clean))?.scope ?? null
  );
}

export const hashMcpToken = (token: string) => createHash('sha256').update(token).digest('hex');

const invalidToken = () =>
  new AppError(
    401,
    'UNAUTHENTICATED',
    'This personal access token is not valid any more. Create a new one in your account settings.',
  );

async function toDto(token: McpTokenDoc, now = Date.now()): Promise<McpTokenDto> {
  const projects = token.projectIds.length
    ? await Project.find({ _id: { $in: token.projectIds } }).select('name')
    : [];
  return {
    id: token.id,
    name: token.name,
    hint: token.hint,
    scope: token.scope,
    projects: projects.map((project) => ({ id: project.id, name: project.name })),
    createdAt: token.createdAt.toISOString(),
    expiresAt: token.expiresAt.toISOString(),
    lastUsedAt: token.lastUsedAt?.toISOString() ?? null,
    revokedAt: token.revokedAt?.toISOString() ?? null,
    status: token.revokedAt ? 'revoked' : token.expiresAt.getTime() <= now ? 'expired' : 'active',
  };
}

/** Personal access tokens for the MCP server: created and revoked in the web app only. */
export function createMcpTokenService() {
  async function findOwn(user: UserDoc, tokenId: string): Promise<McpTokenDoc> {
    if (!isObjectIdOrHexString(tokenId)) throw notFound('Token not found.');
    const token = await McpToken.findOne({ _id: tokenId, userId: user._id });
    if (!token) throw notFound('Token not found.');
    return token;
  }

  function audit(user: UserDoc, token: McpTokenDoc, action: string, meta: RequestMeta) {
    return recordAudit({
      actorId: user._id,
      action,
      targetType: 'mcp_token',
      targetId: token._id,
      targetLabel: token.name,
      after: { scope: token.scope, projects: token.projectIds.length },
      meta,
    });
  }

  return {
    /** Active tokens, plus those that ended in the last 30 days. */
    async list(user: UserDoc): Promise<McpTokenDto[]> {
      const since = new Date(Date.now() - 30 * 86_400_000);
      const tokens = await McpToken.find({
        userId: user._id,
        $or: [{ revokedAt: null }, { revokedAt: { $gte: since } }],
        expiresAt: { $gte: since },
      })
        .sort({ createdAt: -1 })
        .limit(50);
      return Promise.all(tokens.map((token) => toDto(token)));
    },

    async create(
      user: UserDoc,
      input: CreateMcpTokenInput,
      meta: RequestMeta,
    ): Promise<McpTokenCreatedDto> {
      const active = await McpToken.countDocuments({
        userId: user._id,
        revokedAt: null,
        expiresAt: { $gt: new Date() },
      });
      if (active >= MAX_MCP_TOKENS) {
        throw badRequest(
          'VALIDATION_ERROR',
          `You can have up to ${MAX_MCP_TOKENS} active tokens. Revoke one you no longer use.`,
        );
      }
      // A token can only be limited to projects its owner can open (anything else is 404).
      const projectIds: Types.ObjectId[] = [];
      for (const projectId of input.projectIds ?? []) {
        projectIds.push((await getProjectAccess(user.id, projectId)).project._id);
      }
      const secret = `tkp_${randomBytes(32).toString('base64url')}`;
      const token = await McpToken.create({
        userId: user._id,
        name: input.name,
        tokenHash: hashMcpToken(secret),
        hint: `${secret.slice(0, 8)}…`,
        scope: input.scope,
        projectIds,
        expiresAt: new Date(Date.now() + MCP_TOKEN_TTL_DAYS * 86_400_000),
      });
      await audit(user, token, 'mcp_token.created', meta);
      await logSecurityEvent('mcp_token.created', {
        userId: user._id,
        meta,
        details: { tokenId: token.id, scope: token.scope },
      });
      return { token: secret, mcpToken: await toDto(token) };
    },

    async revoke(user: UserDoc, tokenId: string, meta: RequestMeta): Promise<McpTokenDto> {
      const token = await findOwn(user, tokenId);
      if (!token.revokedAt) {
        token.revokedAt = new Date();
        token.revokedReason = 'revoked_by_user';
        await token.save();
        await audit(user, token, 'mcp_token.revoked', meta);
        await logSecurityEvent('mcp_token.revoked', {
          userId: user._id,
          meta,
          details: { tokenId: token.id },
        });
      }
      return toDto(token);
    },

    async calls(user: UserDoc, tokenId: string): Promise<McpCallDto[]> {
      const token = await findOwn(user, tokenId);
      const calls = await McpCall.find({ tokenId: token._id }).sort({ at: -1 }).limit(50);
      return calls.map((call) => ({
        method: call.method,
        path: call.path,
        status: call.status,
        at: call.at.toISOString(),
      }));
    },

    /** The MCP server's sign-in: the token's owner, or 401. Updates "last used" once a minute. */
    async authenticate(
      secret: string,
      meta: RequestMeta,
    ): Promise<{ token: McpTokenDoc; user: UserDoc }> {
      if (!MCP_TOKEN_PATTERN.test(secret)) throw invalidToken();
      const token = await McpToken.findOne({ tokenHash: hashMcpToken(secret) });
      if (!token || token.revokedAt || token.expiresAt.getTime() <= Date.now()) {
        await logSecurityEvent('mcp_token.invalid', {
          meta,
          details: { reason: !token ? 'unknown' : token.revokedAt ? 'revoked' : 'expired' },
          ...(token ? { userId: token.userId } : {}),
        });
        throw invalidToken();
      }
      const user = await User.findOne({ _id: token.userId, deletedAt: null });
      if (!user) throw invalidToken();
      if (!token.lastUsedAt || Date.now() - token.lastUsedAt.getTime() > 60_000) {
        token.lastUsedAt = new Date();
        await McpToken.updateOne({ _id: token._id }, { $set: { lastUsedAt: token.lastUsedAt } });
      }
      return { token, user };
    },

    /** Password changes, resets and account deletion end every token. */
    async revokeAll(userId: string, reason: string, session?: ClientSession): Promise<void> {
      await McpToken.updateMany(
        { userId, revokedAt: null },
        { $set: { revokedAt: new Date(), revokedReason: reason } },
        session ? { session } : {},
      );
    },
  };
}

export type McpTokenService = ReturnType<typeof createMcpTokenService>;
