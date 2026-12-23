import {
  createProjectSchema,
  createWorkspaceSchema,
  transferOwnershipSchema,
  updateWorkspaceMemberSchema,
  updateWorkspaceSchema,
} from '@teevrakarya/shared';
import type { Request, Response } from 'express';
import { getAuth, param, requestMeta } from '../lib/http';
import type { Services } from '../services';

export function createWorkspacesController({ services }: { services: Services }) {
  const { workspaces } = services;
  return {
    list: async (req: Request, res: Response) => {
      res.json({ workspaces: await workspaces.listMine(getAuth(req).userId) });
    },

    create: async (req: Request, res: Response) => {
      const input = createWorkspaceSchema.parse(req.body);
      const workspace = await workspaces.create(getAuth(req).user, input, requestMeta(req));
      res.status(201).json({ workspace });
    },

    get: async (req: Request, res: Response) => {
      res.json({ workspace: await workspaces.get(getAuth(req).userId, param(req, 'workspaceId')) });
    },

    update: async (req: Request, res: Response) => {
      const input = updateWorkspaceSchema.parse(req.body);
      const workspace = await workspaces.update(
        getAuth(req).userId,
        param(req, 'workspaceId'),
        input,
        requestMeta(req),
      );
      res.json({ workspace });
    },

    members: async (req: Request, res: Response) => {
      res.json({
        members: await workspaces.listMembers(getAuth(req).userId, param(req, 'workspaceId')),
      });
    },

    changeMemberRole: async (req: Request, res: Response) => {
      const input = updateWorkspaceMemberSchema.parse(req.body);
      await workspaces.changeRole(
        getAuth(req).userId,
        param(req, 'workspaceId'),
        param(req, 'userId'),
        input,
        requestMeta(req),
      );
      res.status(204).end();
    },

    removeMember: async (req: Request, res: Response) => {
      await workspaces.removeMember(
        getAuth(req).userId,
        param(req, 'workspaceId'),
        param(req, 'userId'),
        requestMeta(req),
      );
      res.status(204).end();
    },

    transferOwnership: async (req: Request, res: Response) => {
      const input = transferOwnershipSchema.parse(req.body);
      await workspaces.transferOwnership(
        getAuth(req).userId,
        param(req, 'workspaceId'),
        input,
        requestMeta(req),
      );
      res.status(204).end();
    },

    leave: async (req: Request, res: Response) => {
      await workspaces.leave(getAuth(req).userId, param(req, 'workspaceId'), requestMeta(req));
      res.status(204).end();
    },

    projects: async (req: Request, res: Response) => {
      res.json({
        projects: await workspaces.listProjects(getAuth(req).userId, param(req, 'workspaceId')),
      });
    },

    createProject: async (req: Request, res: Response) => {
      const input = createProjectSchema.parse(req.body);
      const project = await workspaces.createProject(
        getAuth(req).user,
        param(req, 'workspaceId'),
        input,
        requestMeta(req),
      );
      res.status(201).json({ project });
    },
  };
}
