import { MCP_TOKEN_PREFIX } from '@teevrakarya/shared';
import type { NextFunction, Request, Response } from 'express';
import type { Logger } from 'pino';
import type { Env } from '../config/env';
import { AppError, forbidden, notFound, unauthorized } from '../lib/errors';
import { getAuth, requestMeta } from '../lib/http';
import { verifyAccessToken } from '../lib/jwt';
import { McpCall } from '../models/mcp.model';
import { mcpRouteScope, type McpTokenService } from '../services/mcp-tokens';
import type { SessionService } from '../services/sessions';

/** The API path without its /api/v1 prefix or query string, e.g. /projects/:id/requests. */
export function apiPath(req: Request): string {
  return (req.originalUrl.split('?')[0] ?? '').replace(/^\/api\/v1/, '') || '/';
}

export function createAuthMiddleware({
  env,
  sessions,
  mcpTokens,
  logger,
}: {
  env: Env;
  sessions: SessionService;
  mcpTokens: McpTokenService;
  logger: Logger;
}) {
  /**
   * A personal access token (the MCP server). It may call only the routes in MCP_ROUTES, within
   * its scope and projects, and every call is recorded. The normal permission checks still apply.
   */
  async function mcpAuth(req: Request, res: Response, secret: string): Promise<void> {
    const { token, user } = await mcpTokens.authenticate(secret, requestMeta(req));
    const path = apiPath(req);
    // Recorded whatever happens next: refused attempts are the ones worth seeing.
    res.on('finish', () => {
      McpCall.create({
        tokenId: token._id,
        userId: user._id,
        method: req.method,
        path: path.slice(0, 300),
        status: res.statusCode,
        at: new Date(),
      }).catch((error: unknown) => logger.warn({ err: error }, 'Could not record an MCP call'));
      logger.info(
        { via: 'mcp', tokenId: token.id, method: req.method, path, status: res.statusCode },
        'MCP call',
      );
    });
    const needed = mcpRouteScope(req.method, path);
    if (!needed) {
      throw forbidden('Personal access tokens can’t do this. Use the Teevrakarya web app instead.');
    }
    if (needed === 'write' && token.scope !== 'write') {
      throw forbidden('This token is read-only. Create a read-and-write token to make changes.');
    }
    const projectId = /^\/projects\/([a-f\d]{24})/i.exec(path)?.[1];
    if (
      projectId &&
      token.projectIds.length > 0 &&
      !token.projectIds.some((id) => id.equals(projectId))
    ) {
      throw notFound('Project not found.');
    }
    req.auth = {
      userId: user.id,
      sessionId: '',
      user,
      mcp: {
        tokenId: token.id,
        scope: token.scope,
        projectIds: token.projectIds.map(String),
      },
    };
  }

  /**
   * Checks the Bearer credential: a web access token (then its session must still be live and the
   * user must still exist), or a personal access token for the MCP server.
   */
  async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
    const header = req.get('authorization');
    if (!header?.startsWith('Bearer ')) throw unauthorized();
    const credential = header.slice('Bearer '.length).trim();
    if (credential.startsWith(MCP_TOKEN_PREFIX)) {
      await mcpAuth(req, res, credential);
      next();
      return;
    }
    const claims = await verifyAccessToken(credential, env.JWT_ACCESS_SECRET);
    const user = await sessions.validate(claims.sessionId, claims.userId);
    req.auth = { userId: user.id, sessionId: claims.sessionId, user };
    next();
  }

  /** Creating projects and inviting people needs a verified email. */
  function requireVerifiedEmail(req: Request, _res: Response, next: NextFunction): void {
    const { user } = getAuth(req);
    if (!user.emailVerifiedAt) {
      throw new AppError(
        403,
        'EMAIL_NOT_VERIFIED',
        `Verify your email first. We sent a link to ${user.email}.`,
      );
    }
    next();
  }

  return { requireAuth, requireVerifiedEmail };
}
