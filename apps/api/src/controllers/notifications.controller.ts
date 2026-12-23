import { markNotificationsReadSchema } from '@teevrakarya/shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { getAuth } from '../lib/http';
import type { Services } from '../services';

const listQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30) });

/** The signed-in user's own notifications. There is no way to read anyone else's. */
export function createNotificationsController({ services }: { services: Services }) {
  return {
    list: async (req: Request, res: Response) => {
      const { limit } = listQuery.parse(req.query);
      res.json(await services.notifications.list(getAuth(req).user, limit));
    },

    markRead: async (req: Request, res: Response) => {
      const input = markNotificationsReadSchema.parse(req.body);
      await services.notifications.markRead(getAuth(req).user, input);
      res.status(204).end();
    },
  };
}
