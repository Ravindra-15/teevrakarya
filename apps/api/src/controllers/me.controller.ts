import {
  changePasswordSchema,
  createMcpTokenSchema,
  deleteAccountSchema,
  updateProfileSchema,
} from '@teevrakarya/shared';
import type { Request, Response } from 'express';
import type { Env } from '../config/env';
import { clearRefreshCookie, getAuth, param, requestMeta } from '../lib/http';
import { toUserDto } from '../serializers';
import type { Services } from '../services';
import { logSecurityEvent } from '../services/audit';

export function createMeController({ services, env }: { services: Services; env: Env }) {
  return {
    get: (req: Request, res: Response) => {
      res.json({ user: toUserDto(getAuth(req).user) });
    },

    update: async (req: Request, res: Response) => {
      const input = updateProfileSchema.parse(req.body);
      const user = await services.profile.update(getAuth(req).user, input, requestMeta(req));
      res.json({ user: toUserDto(user) });
    },

    changePassword: async (req: Request, res: Response) => {
      const input = changePasswordSchema.parse(req.body);
      const { user, sessionId } = getAuth(req);
      await services.auth.changePassword(user, input, requestMeta(req), sessionId);
      res.json({ changed: true });
    },

    /** "Sign out everywhere": revokes every session, including this one. */
    logoutAll: async (req: Request, res: Response) => {
      const { userId } = getAuth(req);
      await services.sessions.revokeAll(userId, 'logout_all');
      await logSecurityEvent('sessions.revoked_all', { userId, meta: requestMeta(req) });
      clearRefreshCookie(res, env);
      res.status(204).end();
    },

    exportData: async (req: Request, res: Response) => {
      const data = await services.privacy.exportData(getAuth(req).user);
      const date = new Date().toISOString().slice(0, 10);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="teevrakarya-my-data-${date}.json"`,
      );
      res.json(data);
    },

    listMcpTokens: async (req: Request, res: Response) => {
      res.json({ tokens: await services.mcpTokens.list(getAuth(req).user) });
    },

    createMcpToken: async (req: Request, res: Response) => {
      const input = createMcpTokenSchema.parse(req.body);
      res
        .status(201)
        .json(await services.mcpTokens.create(getAuth(req).user, input, requestMeta(req)));
    },

    revokeMcpToken: async (req: Request, res: Response) => {
      res.json({
        token: await services.mcpTokens.revoke(
          getAuth(req).user,
          param(req, 'tokenId'),
          requestMeta(req),
        ),
      });
    },

    mcpCalls: async (req: Request, res: Response) => {
      res.json({
        calls: await services.mcpTokens.calls(getAuth(req).user, param(req, 'tokenId')),
      });
    },

    deleteAccount: async (req: Request, res: Response) => {
      const input = deleteAccountSchema.parse(req.body);
      await services.privacy.deleteAccount(getAuth(req).user, input, requestMeta(req));
      clearRefreshCookie(res, env);
      res.status(204).end();
    },
  };
}
