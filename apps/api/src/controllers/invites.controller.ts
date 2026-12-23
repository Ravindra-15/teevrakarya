import { inviteRegisterSchema } from '@teevrakarya/shared';
import type { Request, Response } from 'express';
import { getAuth, param, requestMeta } from '../lib/http';
import type { Services } from '../services';
import type { AuthController } from './auth.controller';

export function createInvitesController({
  services,
  auth,
}: {
  services: Services;
  auth: AuthController;
}) {
  return {
    preview: async (req: Request, res: Response) => {
      res.json({ invite: await services.invites.preview(param(req, 'token')) });
    },

    /** New account from the invite link, then signed straight in. */
    register: async (req: Request, res: Response) => {
      const input = inviteRegisterSchema.parse(req.body);
      const { user, projectId } = await services.accounts.registerWithInvite(
        param(req, 'token'),
        input,
        requestMeta(req),
      );
      await auth.startSession(req, res, user, 201, { projectId });
    },

    accept: async (req: Request, res: Response) => {
      const result = await services.invites.accept(
        param(req, 'token'),
        getAuth(req).user,
        requestMeta(req),
      );
      res.json(result);
    },
  };
}
