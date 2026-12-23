import { CSRF_HEADER, CSRF_HEADER_VALUE } from '@teevrakarya/shared';
import type { NextFunction, Request, Response } from 'express';
import { forbidden } from '../lib/errors';

/**
 * Refresh and logout are authenticated by cookie. Besides SameSite=Strict, they require a custom
 * header, which another site cannot send without passing our CORS allow-list.
 */
export function requireCsrfHeader(req: Request, _res: Response, next: NextFunction): void {
  if (req.get(CSRF_HEADER) !== CSRF_HEADER_VALUE) {
    throw forbidden(
      'This request was blocked for your safety. Refresh the page and try again.',
      'CSRF_FAILED',
    );
  }
  next();
}
