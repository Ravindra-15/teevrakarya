import { createFromDraftSchema, submitFeedbackSchema } from '@teevrakarya/shared';
import type { Request, Response } from 'express';
import { notFound } from '../lib/errors';
import { getAuth, param, requestMeta } from '../lib/http';
import { getProjectContext } from '../middleware/project-access';
import { uploadedFiles } from '../middleware/uploads';
import type { Services } from '../services';

/** Feedback intake inside one project, plus signed screenshot links. */
export function createFeedbackController({ services }: { services: Services }) {
  const { feedback } = services;
  const feedbackId = (req: Request) => param(req, 'feedbackId');

  return {
    list: async (req: Request, res: Response) => {
      res.json({ feedback: await feedback.list(getProjectContext(req), getAuth(req).user) });
    },

    submit: async (req: Request, res: Response) => {
      const input = submitFeedbackSchema.parse(req.body ?? {});
      const created = await feedback.submit(
        getProjectContext(req),
        getAuth(req).user,
        input,
        uploadedFiles(req),
        requestMeta(req),
      );
      res.status(201).json({ feedback: created });
    },

    get: async (req: Request, res: Response) => {
      res.json({
        feedback: await feedback.get(getProjectContext(req), getAuth(req).user, feedbackId(req)),
      });
    },

    remove: async (req: Request, res: Response) => {
      await feedback.remove(
        getProjectContext(req),
        getAuth(req).user,
        feedbackId(req),
        requestMeta(req),
      );
      res.status(204).end();
    },

    createFromDraft: async (req: Request, res: Response) => {
      const input = createFromDraftSchema.parse(req.body);
      const result = await feedback.createFromDraft(
        getProjectContext(req),
        getAuth(req).user,
        feedbackId(req),
        param(req, 'draftId'),
        input,
        requestMeta(req),
      );
      res.status(201).json(result);
    },

    discardDraft: async (req: Request, res: Response) => {
      res.json({
        feedback: await feedback.setDraftDiscarded(
          getProjectContext(req),
          getAuth(req).user,
          feedbackId(req),
          param(req, 'draftId'),
          true,
        ),
      });
    },

    restoreDraft: async (req: Request, res: Response) => {
      res.json({
        feedback: await feedback.setDraftDiscarded(
          getProjectContext(req),
          getAuth(req).user,
          feedbackId(req),
          param(req, 'draftId'),
          false,
        ),
      });
    },

    deleteUpload: async (req: Request, res: Response) => {
      res.json({
        feedback: await feedback.deleteUpload(
          getProjectContext(req),
          getAuth(req).user,
          feedbackId(req),
          param(req, 'uploadId'),
          requestMeta(req),
        ),
      });
    },

    releaseUpload: async (req: Request, res: Response) => {
      res.json({
        feedback: await feedback.releaseUpload(
          getProjectContext(req),
          getAuth(req).user,
          feedbackId(req),
          param(req, 'uploadId'),
          requestMeta(req),
        ),
      });
    },

    /** Signed links only: no session needed, because <img> tags cannot send the access token. */
    readFile: async (req: Request, res: Response) => {
      const file = await feedback.readFile(param(req, 'uploadId'), {
        exp: req.query.exp,
        s: req.query.s,
        sig: req.query.sig,
      });
      if (!file) throw notFound('File not found.');
      res.set({
        'Content-Type': file.mimeType,
        'Content-Length': String(file.data.length),
        'Cache-Control': 'private, max-age=300',
        'Content-Disposition': 'inline; filename="screenshot.webp"',
        'Content-Security-Policy': "default-src 'none'; sandbox",
        'Cross-Origin-Resource-Policy': 'same-origin',
      });
      res.send(file.data);
    },
  };
}
