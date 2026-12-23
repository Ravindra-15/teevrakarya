import type { ErrorCode } from '@teevrakarya/shared';

export interface AppErrorExtra {
  fieldErrors?: Record<string, string>;
  retryAfterSeconds?: number;
  details?: Record<string, unknown>;
}

/** An error that is safe to show to the client. Anything else becomes a generic 500. */
export class AppError extends Error {
  readonly status: number;
  readonly code: ErrorCode;
  readonly extra: AppErrorExtra;

  constructor(status: number, code: ErrorCode, message: string, extra: AppErrorExtra = {}) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const badRequest = (code: ErrorCode, message: string, extra?: AppErrorExtra) =>
  new AppError(400, code, message, extra);

export const unauthorized = (
  code: ErrorCode = 'UNAUTHENTICATED',
  message = 'Please sign in to continue.',
) => new AppError(401, code, message);

export const forbidden = (
  message = "You don't have permission to do that.",
  code: ErrorCode = 'FORBIDDEN',
) => new AppError(403, code, message);

/** Also used for resources in projects the caller cannot see, so their existence never leaks. */
export const notFound = (message = 'Not found.') => new AppError(404, 'NOT_FOUND', message);

export const conflict = (code: ErrorCode, message: string, extra?: AppErrorExtra) =>
  new AppError(409, code, message, extra);

export const gone = (code: ErrorCode, message: string) => new AppError(410, code, message);

export const sessionEnded = () =>
  unauthorized('SESSION_EXPIRED', 'Your session has ended. Please sign in again.');

/** MongoDB duplicate-key error (E11000). */
export function isDuplicateKeyError(error: unknown, field?: string): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as { code?: unknown; keyPattern?: Record<string, unknown> };
  if (candidate.code !== 11000) return false;
  return field ? Boolean(candidate.keyPattern && field in candidate.keyPattern) : true;
}
