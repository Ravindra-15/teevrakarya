import {
  createInviteSchema,
  updateProjectMemberSchema,
  updateProjectSchema,
} from '@teevrakarya/shared';
import type { Request, Response } from 'express';
import { getAuth, param, requestMeta } from '../lib/http';
import type { Services } from '../services';

export function createProjectsController({ services }: { services: Services }) {
  const { projects, invites } = services;
  return {
    list: async (req: Request, res: Response) => {
      const { userId, mcp } = getAuth(req);
      const mine = await projects.listMine(userId);
      // A personal access token limited to some projects lists only those.
      const allowed = mcp?.projectIds.length ? new Set(mcp.projectIds) : null;
      res.json({ projects: allowed ? mine.filter((project) => allowed.has(project.id)) : mine });
    },

    get: async (req: Request, res: Response) => {
      res.json({ project: await projects.get(getAuth(req).userId, param(req, 'projectId')) });
    },

    update: async (req: Request, res: Response) => {
      const input = updateProjectSchema.parse(req.body);
      const project = await projects.update(
        getAuth(req).userId,
        param(req, 'projectId'),
        input,
        requestMeta(req),
      );
      res.json({ project });
    },

    members: async (req: Request, res: Response) => {
      res.json({
        members: await projects.listMembers(getAuth(req).userId, param(req, 'projectId')),
      });
    },

    changeMemberRole: async (req: Request, res: Response) => {
      const input = updateProjectMemberSchema.parse(req.body);
      await projects.changeMemberRole(
        getAuth(req).userId,
        param(req, 'projectId'),
        param(req, 'userId'),
        input,
        requestMeta(req),
      );
      res.status(204).end();
    },

    removeMember: async (req: Request, res: Response) => {
      await projects.removeMember(
        getAuth(req).userId,
        param(req, 'projectId'),
        param(req, 'userId'),
        requestMeta(req),
      );
      res.status(204).end();
    },

    listInvites: async (req: Request, res: Response) => {
      res.json({ invites: await invites.list(getAuth(req).userId, param(req, 'projectId')) });
    },

    createInvite: async (req: Request, res: Response) => {
      const input = createInviteSchema.parse(req.body);
      const invite = await invites.create(
        getAuth(req).user,
        param(req, 'projectId'),
        input,
        requestMeta(req),
      );
      res.status(201).json({ invite });
    },

    resendInvite: async (req: Request, res: Response) => {
      const invite = await invites.resend(
        getAuth(req).user,
        param(req, 'projectId'),
        param(req, 'inviteId'),
        requestMeta(req),
      );
      res.json({ invite });
    },

    revokeInvite: async (req: Request, res: Response) => {
      await invites.revoke(
        getAuth(req).userId,
        param(req, 'projectId'),
        param(req, 'inviteId'),
        requestMeta(req),
      );
      res.status(204).end();
    },
  };
}
