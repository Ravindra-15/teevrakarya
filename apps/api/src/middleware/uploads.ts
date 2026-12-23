import { MAX_UPLOAD_BYTES, MAX_UPLOADS_PER_FEEDBACK } from '@teevrakarya/shared';
import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { AppError } from '../lib/errors';

/**
 * Screenshot uploads, kept in memory only for the length of the request (never written to disk).
 * Size and count limits stop large bodies early; the service then checks each file's real type.
 */
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: MAX_UPLOADS_PER_FEEDBACK,
    fields: 5,
    fieldSize: 100 * 1024,
    parts: MAX_UPLOADS_PER_FEEDBACK + 5,
    headerPairs: 100,
  },
});

const handler = upload.array('files', MAX_UPLOADS_PER_FEEDBACK);

export function acceptScreenshots(req: Request, res: Response, next: NextFunction): void {
  void handler(req, res, (error: unknown) => {
    if (!error) {
      next();
      return;
    }
    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        next(
          new AppError(413, 'PAYLOAD_TOO_LARGE', 'Each screenshot must be 5 MB or smaller.', {
            fieldErrors: { files: 'Each screenshot must be 5 MB or smaller.' },
          }),
        );
        return;
      }
      if (
        error.code === 'LIMIT_FILE_COUNT' ||
        (error.code === 'LIMIT_UNEXPECTED_FILE' && error.field === 'files')
      ) {
        next(
          new AppError(
            400,
            'TOO_MANY_FILES',
            `Attach up to ${MAX_UPLOADS_PER_FEEDBACK} screenshots.`,
          ),
        );
        return;
      }
      next(
        new AppError(400, 'VALIDATION_ERROR', 'The upload could not be read. Please try again.'),
      );
      return;
    }
    next(error);
  });
}

/** Files multer accepted for this request (none for a JSON body). */
export function uploadedFiles(req: Request): Express.Multer.File[] {
  return Array.isArray(req.files) ? req.files : [];
}
