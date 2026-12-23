import type { ApiErrorBody } from '@teevrakarya/shared';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import type { Logger } from 'pino';
import { ZodError } from 'zod';
import { AppError, isDuplicateKeyError } from '../lib/errors';

export const notFoundHandler: RequestHandler = (_req, _res, next) => {
  next(new AppError(404, 'NOT_FOUND', 'This route does not exist.'));
};

function fieldErrorsFrom(error: ZodError): Record<string, string> {
  const fieldErrors: Record<string, string> = {};
  for (const issue of error.issues) {
    const key = issue.path.map(String).join('.') || '_';
    fieldErrors[key] ??= issue.message;
  }
  return fieldErrors;
}

/**
 * Turns any error into the standard error body. Clients only ever see safe messages:
 * stack traces and internal details stay in the server logs.
 */
export function createErrorHandler(logger: Logger): ErrorRequestHandler {
  return (error: unknown, req, res, _next) => {
    const requestId =
      typeof req.id === 'string' || typeof req.id === 'number' ? String(req.id) : undefined;
    let status = 500;
    let body: ApiErrorBody['error'] = {
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong on our side. Please try again.',
      requestId,
    };

    if (error instanceof ZodError) {
      const fieldErrors = fieldErrorsFrom(error);
      status = 400;
      body = {
        code: 'VALIDATION_ERROR',
        message: fieldErrors._ ?? 'Please check the highlighted fields.',
        fieldErrors,
        requestId,
      };
    } else if (error instanceof AppError) {
      status = error.status;
      body = { code: error.code, message: error.message, ...error.extra, requestId };
      if (error.extra.retryAfterSeconds)
        res.setHeader('Retry-After', String(error.extra.retryAfterSeconds));
    } else if (isDuplicateKeyError(error)) {
      status = 409;
      body = { code: 'CONFLICT', message: 'That already exists.', requestId };
    } else if (typeof error === 'object' && error !== null && 'type' in error) {
      // Errors from express.json(): malformed or oversized bodies.
      const type = (error as { type?: unknown }).type;
      if (type === 'entity.parse.failed') {
        status = 400;
        body = {
          code: 'VALIDATION_ERROR',
          message: 'The request body is not valid JSON.',
          requestId,
        };
      } else if (type === 'entity.too.large') {
        status = 413;
        body = { code: 'PAYLOAD_TOO_LARGE', message: 'The request is too large.', requestId };
      }
    }

    if (status >= 500) {
      logger.error({ err: error, requestId, path: req.path }, 'Unhandled error');
    }
    res.status(status).json({ error: body } satisfies ApiErrorBody);
  };
}
