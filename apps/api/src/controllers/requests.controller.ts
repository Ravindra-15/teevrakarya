import {
  archiveRequestSchema,
  createCommentSchema,
  createRequestSchema,
  historyQuerySchema,
  meetingSchema,
  moveRequestSchema,
  requestListQuerySchema,
  updateCommentSchema,
  updateRequestSchema,
  versionOnlySchema,
} from '@teevrakarya/shared';
import type { Request, Response } from 'express';
import { getAuth, param, requestMeta } from '../lib/http';
import { getProjectContext } from '../middleware/project-access';
import type { Services } from '../services';

/** Requests, comments, meetings and history inside one project (the project is loaded by middleware). */
export function createRequestsController({ services }: { services: Services }) {
  const { requests, comments, meetings, history } = services;
  const key = (req: Request) => param(req, 'key');

  return {
    list: async (req: Request, res: Response) => {
      const query = requestListQuerySchema.parse(req.query);
      res.json({ requests: await requests.list(getProjectContext(req), getAuth(req).user, query) });
    },

    create: async (req: Request, res: Response) => {
      const input = createRequestSchema.parse(req.body);
      const request = await requests.create(
        getProjectContext(req),
        getAuth(req).user,
        input,
        requestMeta(req),
      );
      res.status(201).json({ request });
    },

    get: async (req: Request, res: Response) => {
      res.json({
        request: await requests.get(getProjectContext(req), getAuth(req).user, key(req)),
      });
    },

    update: async (req: Request, res: Response) => {
      const input = updateRequestSchema.parse(req.body);
      const request = await requests.update(
        getProjectContext(req),
        getAuth(req).user,
        key(req),
        input,
        requestMeta(req),
      );
      res.json({ request });
    },

    move: async (req: Request, res: Response) => {
      const input = moveRequestSchema.parse(req.body);
      const request = await requests.move(
        getProjectContext(req),
        getAuth(req).user,
        key(req),
        input,
        requestMeta(req),
      );
      res.json({ request });
    },

    confirm: async (req: Request, res: Response) => {
      const input = versionOnlySchema.parse(req.body);
      const request = await requests.confirm(
        getProjectContext(req),
        getAuth(req).user,
        key(req),
        input,
        requestMeta(req),
      );
      res.json({ request });
    },

    archive: async (req: Request, res: Response) => {
      const input = archiveRequestSchema.parse(req.body);
      const request = await requests.archive(
        getProjectContext(req),
        getAuth(req).user,
        key(req),
        input,
        requestMeta(req),
      );
      res.json({ request });
    },

    listComments: async (req: Request, res: Response) => {
      res.json({
        comments: await comments.list(getProjectContext(req), getAuth(req).user, key(req)),
      });
    },

    createComment: async (req: Request, res: Response) => {
      const input = createCommentSchema.parse(req.body);
      const comment = await comments.create(
        getProjectContext(req),
        getAuth(req).user,
        key(req),
        input,
        requestMeta(req),
      );
      res.status(201).json({ comment });
    },

    updateComment: async (req: Request, res: Response) => {
      const input = updateCommentSchema.parse(req.body);
      const comment = await comments.update(
        getProjectContext(req),
        getAuth(req).user,
        key(req),
        param(req, 'commentId'),
        input,
        requestMeta(req),
      );
      res.json({ comment });
    },

    deleteComment: async (req: Request, res: Response) => {
      await comments.remove(
        getProjectContext(req),
        getAuth(req).user,
        key(req),
        param(req, 'commentId'),
        requestMeta(req),
      );
      res.status(204).end();
    },

    listMeetings: async (req: Request, res: Response) => {
      res.json({ meetings: await meetings.list(getProjectContext(req)) });
    },

    createMeeting: async (req: Request, res: Response) => {
      const input = meetingSchema.parse(req.body);
      const meeting = await meetings.create(
        getProjectContext(req),
        getAuth(req).user,
        input,
        requestMeta(req),
      );
      res.status(201).json({ meeting });
    },

    updateMeeting: async (req: Request, res: Response) => {
      const input = meetingSchema.parse(req.body);
      const meeting = await meetings.update(
        getProjectContext(req),
        getAuth(req).user,
        param(req, 'meetingId'),
        input,
        requestMeta(req),
      );
      res.json({ meeting });
    },

    history: async (req: Request, res: Response) => {
      const query = historyQuerySchema.parse(req.query);
      res.json(await history.page(getProjectContext(req), getAuth(req).user, query));
    },
  };
}
