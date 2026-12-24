/** Error codes the API returns. The web app reacts to codes, never to message text. */
export const ERROR_CODES = [
  'VALIDATION_ERROR',
  'INVALID_CREDENTIALS',
  'ACCOUNT_LOCKED',
  'UNAUTHENTICATED',
  'TOKEN_EXPIRED',
  'SESSION_EXPIRED',
  'EMAIL_NOT_VERIFIED',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'EMAIL_TAKEN',
  'ACCOUNT_EXISTS',
  'ALREADY_MEMBER',
  'INVITE_INVALID',
  'INVITE_EXPIRED',
  'INVITE_USED',
  'INVITE_REVOKED',
  'INVITE_EMAIL_MISMATCH',
  'LINK_INVALID',
  'LINK_EXPIRED',
  'INDIA_ONLY',
  'TRANSFER_OWNERSHIP_REQUIRED',
  'VERSION_CONFLICT',
  'MOVE_NOT_ALLOWED',
  'GOOGLE_NOT_CONFIGURED',
  'GOOGLE_TOKEN_INVALID',
  'RATE_LIMITED',
  'CSRF_FAILED',
  'PAYLOAD_TOO_LARGE',
  'UNSUPPORTED_FILE',
  'TOO_MANY_FILES',
  // Screenshots can be added to a comment only within an hour of writing it.
  'ATTACH_WINDOW_CLOSED',
  'DRAFT_ALREADY_HANDLED',
  'GITHUB_NOT_CONFIGURED',
  'GITHUB_UNAVAILABLE',
  'REPO_ALREADY_CONNECTED',
  'INTERNAL_ERROR',
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

export interface ApiErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    fieldErrors?: Record<string, string>;
    requestId?: string;
    retryAfterSeconds?: number;
    details?: Record<string, unknown>;
  };
}

/** Header the web app sends on cookie-authenticated calls (refresh, logout) as a CSRF guard. */
export const CSRF_HEADER = 'X-Requested-With';
export const CSRF_HEADER_VALUE = 'teevrakarya';
