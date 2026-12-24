/**
 * A thin client for the Teevrakarya API. It only ever sends the personal access token it was
 * given; the API decides what that token (and its owner's role) may do.
 */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export interface ApiClient {
  get<T>(path: string): Promise<T>;
  post<T>(path: string, body: unknown): Promise<T>;
}

export type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** Tokens travel only over HTTPS, except to this computer during development. */
export function checkBaseUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`TEEVRAKARYA_URL is not a valid URL: ${raw}`);
  }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOCAL_HOSTS.has(url.hostname))) {
    throw new Error(
      'TEEVRAKARYA_URL must use https:// (plain http is allowed only for localhost).',
    );
  }
  return url;
}

export function createApiClient(options: {
  baseUrl: string;
  token: string;
  fetchImpl?: FetchLike;
  timeoutMs?: number;
}): ApiClient {
  const base = checkBaseUrl(options.baseUrl).toString().replace(/\/$/, '');
  const fetchImpl: FetchLike = options.fetchImpl ?? ((input, init) => fetch(input, init));

  async function send<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
    let response: Response;
    try {
      response = await fetchImpl(`${base}/api/v1${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${options.token}`,
          'User-Agent': 'teevrakarya-mcp/0.1',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        signal: AbortSignal.timeout(options.timeoutMs ?? 20_000),
      });
    } catch {
      throw new ApiError(0, 'NETWORK', `Teevrakarya could not be reached at ${base}.`);
    }
    const text = await response.text();
    const data: unknown = text ? JSON.parse(text) : null;
    if (!response.ok) {
      const error = (data as { error?: { code?: string; message?: string } } | null)?.error;
      throw new ApiError(
        response.status,
        error?.code ?? 'ERROR',
        error?.message ?? `Teevrakarya answered ${response.status}.`,
      );
    }
    return data as T;
  }

  return {
    get: (path) => send('GET', path),
    post: (path, body) => send('POST', path, body),
  };
}
