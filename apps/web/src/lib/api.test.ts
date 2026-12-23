import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, setAccessToken } from './api';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('api client', () => {
  beforeEach(() => {
    setAccessToken('old-token');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    setAccessToken(null);
  });

  it('refreshes an expired access token once, even for parallel calls, then retries', async () => {
    const calls: { url: string; auth: string | null }[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn((url: string, init?: RequestInit) => {
        const auth = new Headers(init?.headers).get('Authorization');
        calls.push({ url, auth });
        if (url.endsWith('/auth/refresh')) {
          return Promise.resolve(json(200, { accessToken: 'new-token', user: { id: 'u1' } }));
        }
        if (auth === 'Bearer old-token') {
          return Promise.resolve(
            json(401, { error: { code: 'TOKEN_EXPIRED', message: 'Expired' } }),
          );
        }
        return Promise.resolve(json(200, { ok: true }));
      }),
    );

    const results = await Promise.all([api('/me'), api('/projects')]);

    expect(results).toEqual([{ ok: true }, { ok: true }]);
    expect(calls.filter((call) => call.url.endsWith('/auth/refresh'))).toHaveLength(1);
    expect(calls.filter((call) => call.auth === 'Bearer new-token')).toHaveLength(2);
  });

  it('turns error responses into ApiError with field errors', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() =>
        Promise.resolve(
          json(400, {
            error: {
              code: 'VALIDATION_ERROR',
              message: 'Check the fields',
              fieldErrors: { email: 'Taken' },
            },
          }),
        ),
      ),
    );
    const error = await api('/auth/register', { method: 'POST', body: {}, auth: false }).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({
      status: 400,
      code: 'VALIDATION_ERROR',
      fieldErrors: { email: 'Taken' },
    });
  });

  it('reports network failures in plain words', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new TypeError('Failed to fetch'))),
    );
    await expect(api('/me')).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });
});
