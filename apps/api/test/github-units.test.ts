import { generateKeyPairSync } from 'node:crypto';
import { decodeJwt } from 'jose';
import { describe, expect, it } from 'vitest';
import { checkGithubEnv, githubConfigured, normalizePrivateKey } from '../src/config/github-env';
import { parseEnv } from '../src/config/env';
import { GitHubAuthError, createGitHubGateway } from '../src/github/gateway';
import { signWebhookBody, verifyWebhookSignature } from '../src/github/signature';

describe('webhook signatures', () => {
  const secret = 'webhook-secret-0123456789';
  const body = Buffer.from('{"zen":"Design for failure."}');

  it('accepts GitHub’s signature for the exact body', () => {
    expect(verifyWebhookSignature(secret, body, signWebhookBody(secret, body))).toBe(true);
  });

  it('rejects a changed body, another secret or a malformed header', () => {
    const header = signWebhookBody(secret, body);
    expect(verifyWebhookSignature(secret, Buffer.from(`${body.toString()} `), header)).toBe(false);
    expect(verifyWebhookSignature('another-secret-0123456789', body, header)).toBe(false);
    for (const bad of [
      undefined,
      '',
      'sha1=abc',
      'sha256=zz',
      header.slice(0, -2),
      `${header}00`,
    ]) {
      expect(verifyWebhookSignature(secret, body, bad)).toBe(false);
    }
  });
});

describe('GitHub settings', () => {
  const base = { NODE_ENV: 'test', MONGODB_URI: 'mongodb://x', JWT_ACCESS_SECRET: 'x'.repeat(40) };

  it('needs all of the app settings together', () => {
    expect(() => parseEnv({ ...base, GITHUB_APP_ID: '1' })).toThrow(
      /GitHub needs all of its settings/,
    );
    const env = parseEnv(base);
    expect(githubConfigured(env)).toBe(false);
  });

  it('checks the webhook secret and the key format', () => {
    const issues: string[] = [];
    const ctx = {
      addIssue: (issue: { message?: string }) => void issues.push(issue.message ?? ''),
    };
    checkGithubEnv(
      {
        GITHUB_APP_ID: '1',
        GITHUB_APP_SLUG: 'app',
        GITHUB_APP_PRIVATE_KEY: 'not a key',
        GITHUB_APP_CLIENT_ID: 'Iv1',
        GITHUB_APP_CLIENT_SECRET: 's',
        GITHUB_WEBHOOK_SECRET: 'short',
      },
      ctx as never,
    );
    expect(issues).toEqual([expect.stringMatching(/at least 20/), expect.stringMatching(/PEM/)]);
    expect(normalizePrivateKey('a\\nb')).toBe('a\nb');
  });
});

describe('the GitHub App client (Octokit)', () => {
  const { privateKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs1', format: 'pem' },
    publicKeyEncoding: { type: 'pkcs1', format: 'pem' },
  });
  const env = {
    GITHUB_APP_ID: '4242',
    GITHUB_APP_SLUG: 'teevrakarya',
    GITHUB_APP_PRIVATE_KEY: privateKey,
    GITHUB_APP_CLIENT_ID: 'Iv1.client',
    GITHUB_APP_CLIENT_SECRET: 'client-secret',
    GITHUB_API_URL: 'https://api.github.test',
    GITHUB_WEB_URL: 'https://github.test',
  };

  interface Call {
    method: string;
    url: string;
    auth: string | null;
    body: string | null;
  }

  function fakeGitHub(routes: Record<string, (url: URL) => { status?: number; body: unknown }>) {
    const calls: Call[] = [];
    const fetchImpl = (input: string | URL | Request, init: RequestInit = {}) => {
      const url = new URL(input instanceof Request ? input.url : input.toString());
      const method = (init.method ?? 'GET').toUpperCase();
      const headers = new Headers(init.headers);
      calls.push({
        method,
        url: url.toString(),
        auth: headers.get('authorization'),
        body: typeof init.body === 'string' ? init.body : null,
      });
      const route = routes[`${method} ${url.pathname}`];
      const result = route ? route(url) : { status: 404, body: { message: 'Not Found' } };
      const response = new Response(JSON.stringify(result.body), {
        status: result.status ?? 200,
        headers: { 'content-type': 'application/json' },
      });
      // Real responses know their URL; Octokit's pagination reads it.
      Object.defineProperty(response, 'url', { value: url.toString() });
      return Promise.resolve(response);
    };
    return { calls, fetchImpl: fetchImpl as typeof fetch };
  }

  const tokenRoute = () => ({
    status: 201,
    body: { token: 'ghs_installation', expires_at: new Date(Date.now() + 3_600_000).toISOString() },
  });

  it('signs in as the app and reuses the short-lived installation token', async () => {
    const { calls, fetchImpl } = fakeGitHub({
      'POST /app/installations/7/access_tokens': tokenRoute,
      'GET /installation/repositories': () => ({
        body: {
          total_count: 1,
          repositories: [{ id: 1, full_name: 'acme/web', private: true, default_branch: 'main' }],
        },
      }),
    });
    const gateway = createGitHubGateway(env, { fetch: fetchImpl });
    expect(await gateway.listInstallationRepos(7)).toEqual([
      { id: 1, fullName: 'acme/web', private: true, defaultBranch: 'main' },
    ]);
    await gateway.listInstallationRepos(7);
    const tokenCalls = calls.filter((call) => call.url.endsWith('/access_tokens'));
    expect(tokenCalls).toHaveLength(1);
    const jwt = tokenCalls[0]?.auth?.replace(/^bearer /i, '') ?? '';
    expect(decodeJwt(jwt).iss).toBe('4242');
    const repoCalls = calls.filter((call) => call.url.includes('/installation/repositories'));
    expect(repoCalls.every((call) => call.auth === 'token ghs_installation')).toBe(true);
  });

  it('stops listing commits at the last one it already has', async () => {
    const { calls, fetchImpl } = fakeGitHub({
      'POST /app/installations/7/access_tokens': tokenRoute,
      'GET /repos/acme/web/commits': () => ({
        body: ['c3', 'c2', 'c1'].map((sha) => ({
          sha,
          commit: { message: `msg ${sha}`, author: { name: 'Neha', date: '2026-12-23T10:00:00Z' } },
          author: { login: 'neha' },
        })),
      }),
    });
    const gateway = createGitHubGateway(env, { fetch: fetchImpl });
    const commits = await gateway.listCommits(7, 'acme/web', 'main', {
      limit: 100,
      stopAtSha: 'c1',
    });
    expect(commits.map((commit) => commit.sha)).toEqual(['c3', 'c2']);
    expect(commits[0]).toMatchObject({ authorLogin: 'neha', authorName: 'Neha' });
    expect(calls.find((call) => call.url.includes('/commits'))?.url).toContain('sha=main');
  });

  it('treats unknown repositories as missing, not as errors', async () => {
    const { fetchImpl } = fakeGitHub({ 'POST /app/installations/7/access_tokens': tokenRoute });
    const gateway = createGitHubGateway(env, { fetch: fetchImpl });
    expect(await gateway.getRepo(7, 999)).toBeNull();
  });

  it('exchanges the callback code with the app’s client credentials', async () => {
    const good = fakeGitHub({
      'POST /login/oauth/access_token': () => ({ body: { access_token: 'ghu_user' } }),
    });
    const gateway = createGitHubGateway(env, { fetch: good.fetchImpl });
    expect(await gateway.exchangeCode('code-1')).toBe('ghu_user');
    expect(JSON.parse(good.calls[0]?.body ?? '{}')).toEqual({
      client_id: 'Iv1.client',
      client_secret: 'client-secret',
      code: 'code-1',
    });

    const bad = fakeGitHub({
      'POST /login/oauth/access_token': () => ({ body: { error: 'bad_verification_code' } }),
    });
    await expect(
      createGitHubGateway(env, { fetch: bad.fetchImpl }).exchangeCode('used'),
    ).rejects.toBeInstanceOf(GitHubAuthError);
  });

  it('builds the install link with the one-time state', () => {
    const gateway = createGitHubGateway(env);
    expect(gateway.installUrl('abc/def')).toBe(
      'https://github.test/apps/teevrakarya/installations/new?state=abc%2Fdef',
    );
  });
});
