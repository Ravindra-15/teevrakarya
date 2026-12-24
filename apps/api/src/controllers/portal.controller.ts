import {
  createReleaseNoteSchema,
  releaseNoteVersionSchema,
  updateReleaseNoteSchema,
} from '@teevrakarya/shared';
import type { Request, Response } from 'express';
import { getAuth, param, requestMeta } from '../lib/http';
import { getProjectContext } from '../middleware/project-access';
import { uploadedFiles } from '../middleware/uploads';
import type { Services } from '../services';

/** The client portal (progress), the feature map, release notes and comment screenshots. */
export function createPortalController({ services }: { services: Services }) {
  const { portal, releases, comments } = services;

  return {
    progress: async (req: Request, res: Response) => {
      res.json({ progress: await portal.progress(getProjectContext(req), getAuth(req).user) });
    },

    map: async (req: Request, res: Response) => {
      res.json({ map: await portal.map(getProjectContext(req)) });
    },

    listReleases: async (req: Request, res: Response) => {
      res.json({ releaseNotes: await releases.list(getProjectContext(req)) });
    },

    getRelease: async (req: Request, res: Response) => {
      res.json({ releaseNote: await releases.get(getProjectContext(req), param(req, 'noteId')) });
    },

    createRelease: async (req: Request, res: Response) => {
      const input = createReleaseNoteSchema.parse(req.body);
      res.status(201).json({
        releaseNote: await releases.create(
          getProjectContext(req),
          getAuth(req).user,
          input,
          requestMeta(req),
        ),
      });
    },

    updateRelease: async (req: Request, res: Response) => {
      const input = updateReleaseNoteSchema.parse(req.body);
      res.json({
        releaseNote: await releases.update(
          getProjectContext(req),
          getAuth(req).user,
          param(req, 'noteId'),
          input,
          requestMeta(req),
        ),
      });
    },

    polishRelease: async (req: Request, res: Response) => {
      const { version } = releaseNoteVersionSchema.parse(req.body);
      res.status(202).json({
        releaseNote: await releases.polish(
          getProjectContext(req),
          getAuth(req).user,
          param(req, 'noteId'),
          version,
          requestMeta(req),
        ),
      });
    },

    publishRelease: async (req: Request, res: Response) => {
      const { version } = releaseNoteVersionSchema.parse(req.body);
      res.json({
        releaseNote: await releases.publish(
          getProjectContext(req),
          getAuth(req).user,
          param(req, 'noteId'),
          version,
          requestMeta(req),
        ),
      });
    },

    deleteRelease: async (req: Request, res: Response) => {
      await releases.remove(
        getProjectContext(req),
        getAuth(req).user,
        param(req, 'noteId'),
        requestMeta(req),
      );
      res.status(204).end();
    },

    attach: async (req: Request, res: Response) => {
      res.status(201).json({
        comment: await comments.attach(
          getProjectContext(req),
          getAuth(req).user,
          param(req, 'key'),
          param(req, 'commentId'),
          uploadedFiles(req),
          requestMeta(req),
        ),
      });
    },

    releaseAttachment: async (req: Request, res: Response) => {
      res.json({
        comment: await comments.releaseAttachment(
          getProjectContext(req),
          getAuth(req).user,
          param(req, 'key'),
          param(req, 'commentId'),
          param(req, 'uploadId'),
          requestMeta(req),
        ),
      });
    },
  };
}
