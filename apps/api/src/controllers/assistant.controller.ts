import { askQuestionSchema, reportRequestSchema } from '@teevrakarya/shared';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { getAuth, param, requestMeta } from '../lib/http';
import { getProjectContext } from '../middleware/project-access';
import type { Services } from '../services';

const decisionSchema = z.object({ accept: z.boolean() });

/** The project assistant (questions, daily reports) and AI link suggestions. */
export function createAssistantController({ services }: { services: Services }) {
  const { assistant, code } = services;

  return {
    ask: async (req: Request, res: Response) => {
      const input = askQuestionSchema.parse(req.body);
      res
        .status(201)
        .json({ answer: await assistant.ask(getProjectContext(req), getAuth(req).user, input) });
    },

    report: async (req: Request, res: Response) => {
      const input = reportRequestSchema.parse(req.body);
      res
        .status(201)
        .json({ answer: await assistant.report(getProjectContext(req), getAuth(req).user, input) });
    },

    list: async (req: Request, res: Response) => {
      res.json({ answers: await assistant.list(getProjectContext(req), getAuth(req).user) });
    },

    get: async (req: Request, res: Response) => {
      res.json({
        answer: await assistant.get(
          getProjectContext(req),
          getAuth(req).user,
          param(req, 'answerId'),
        ),
      });
    },

    clear: async (req: Request, res: Response) => {
      res.json(await assistant.clear(getProjectContext(req), getAuth(req).user));
    },

    suggestions: async (req: Request, res: Response) => {
      res.json({ suggestions: await code.suggestions(getProjectContext(req), getAuth(req).user) });
    },

    decide: async (req: Request, res: Response) => {
      const input = decisionSchema.parse(req.body);
      res.json(
        await code.decideSuggestion(
          getProjectContext(req),
          getAuth(req).user,
          param(req, 'key'),
          param(req, 'linkId'),
          input.accept,
          requestMeta(req),
        ),
      );
    },
  };
}
