import {
  CSRF_HEADER,
  CSRF_HEADER_VALUE,
  type ApiErrorBody,
  type AuthResponse,
  type ErrorCode,
} from '@teevrakarya/shared';

export class ApiError extends Error {
  readonly status: number;
  readonly code: ErrorCode | 'NETWORK_ERROR';
  readonly fieldErrors: Record<string, string>;
  readonly requestId: string | undefined;
  readonly details: Record<string, unknown> | undefined;
  readonly retryAfterSeconds: number | undefined;

  constructor(
    status: number,
    body: Partial<Omit<ApiErrorBody['error'], 'code' | 'message'>> & {
      code: ErrorCode | 'NETWORK_ERROR';
      message: string;
    },
  ) {
    super(body.message);
    this.name = 'ApiError';
    this.status = status;
    this.code = body.code;
    this.fieldErrors = body.fieldErrors ?? {};
    this.requestId = body.requestId;
    this.details = body.details;
    this.retryAfterSeconds = body.retryAfterSeconds;
  }
}

const BASE = '/api/v1';

/** The access token lives only in memory. The refresh token is an httpOnly cookie JS cannot read. */
let accessToken: string | null = null;

type SessionListener = (session: AuthResponse | null) => void;
const listeners = new Set<SessionListener>();

/** For the live connection (Socket.io), which sends the token in its handshake. */
export function getAccessToken(): string | null {
  return accessToken;
}

export function setAccessToken(token: string | null): void {
  accessToken = token;
}

/** Notified when a session starts (refresh) or ends (refresh failed). */
export function onSessionChange(listener: SessionListener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit(session: AuthResponse | null): void {
  for (const listener of listeners) listener(session);
}

async function exclusive<T>(work: () => Promise<T>): Promise<T> {
  // Web Locks stop two tabs from rotating the same refresh token at once
  // (the server would treat the second use as token theft).
  if (typeof navigator !== 'undefined' && 'locks' in navigator) {
    return navigator.locks.request('teevrakarya-refresh', work);
  }
  return work();
}

let refreshing: Promise<AuthResponse | null> | null = null;

/** Swaps the refresh cookie for a new access token. Parallel callers share one request. */
export function refreshSession(): Promise<AuthResponse | null> {
  refreshing ??= exclusive(async () => {
    try {
      const response = await fetch(`${BASE}/auth/refresh`, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { [CSRF_HEADER]: CSRF_HEADER_VALUE },
      });
      if (!response.ok) {
        accessToken = null;
        return null;
      }
      const session = (await response.json()) as AuthResponse;
      accessToken = session.accessToken;
      emit(session);
      return session;
    } catch {
      return null;
    }
  }).finally(() => {
    refreshing = null;
  });
  return refreshing;
}

export interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  body?: unknown;
  /** Send the access token and refresh it when it expires. Default true. */
  auth?: boolean;
  signal?: AbortSignal;
  headers?: Record<string, string>;
}

const SESSION_CODES = new Set(['TOKEN_EXPIRED', 'UNAUTHENTICATED', 'SESSION_EXPIRED']);

async function errorCode(response: Response): Promise<string | undefined> {
  try {
    const body = (await response.clone().json()) as Partial<ApiErrorBody>;
    return body.error?.code;
  } catch {
    return undefined;
  }
}

async function send(path: string, options: RequestOptions): Promise<Response> {
  const auth = options.auth ?? true;
  const headers: Record<string, string> = { Accept: 'application/json', ...options.headers };
  // Uploads go as multipart form data; the browser sets that content type (with its boundary).
  const isForm = typeof FormData !== 'undefined' && options.body instanceof FormData;
  if (options.body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  try {
    return await fetch(`${BASE}${path}`, {
      method: options.method ?? 'GET',
      credentials: 'same-origin',
      headers,
      body:
        options.body === undefined
          ? undefined
          : isForm
            ? (options.body as FormData)
            : JSON.stringify(options.body),
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') throw error;
    throw new ApiError(0, {
      code: 'NETWORK_ERROR',
      message: "We can't reach Teevrakarya right now. Check your connection and try again.",
    });
  }
}

async function authorizedResponse(path: string, options: RequestOptions): Promise<Response> {
  let response = await send(path, options);
  if (
    response.status === 401 &&
    (options.auth ?? true) &&
    SESSION_CODES.has((await errorCode(response)) ?? '')
  ) {
    const session = await refreshSession();
    if (session) response = await send(path, options);
    else emit(null);
  }
  return response;
}

async function parse<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T;
  const data: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const error = (data as Partial<ApiErrorBody> | null)?.error;
    throw new ApiError(response.status, {
      ...error,
      code: error?.code ?? 'INTERNAL_ERROR',
      message: error?.message ?? 'Something went wrong. Please try again.',
    });
  }
  return data as T;
}

/** JSON API call with automatic, single-flight token refresh. */
export async function api<T>(path: string, options: RequestOptions = {}): Promise<T> {
  return parse<T>(await authorizedResponse(path, options));
}

/** Downloads a file from an authenticated endpoint (for example "download my data"). */
export async function apiDownload(path: string, filename: string): Promise<void> {
  const response = await authorizedResponse(path, {});
  if (!response.ok) await parse(response);
  const url = URL.createObjectURL(await response.blob());
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/** Logout uses the cookie, so it needs the same CSRF header as refresh. */
export async function logoutRequest(): Promise<void> {
  try {
    await fetch(`${BASE}/auth/logout`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { [CSRF_HEADER]: CSRF_HEADER_VALUE },
    });
  } finally {
    accessToken = null;
  }
}
