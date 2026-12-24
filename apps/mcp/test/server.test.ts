import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  ApiError,
  checkBaseUrl,
  createApiClient,
  type ApiClient,
  type FetchLike,
} from '../src/api';
import { createTeevrakaryaServer } from '../src/server';

const PROJECT = 'a'.repeat(24);
const SECOND = 'b'.repeat(24);
const ME = 'c'.repeat(24);

interface Call {
  method: 'GET' | 'POST';
  path: string;
  body?: unknown;
}

/** A scriptable stand-in for the Teevrakarya API. */
function fakeApi(routes: Record<string, (body?: unknown) => unknown>) {
  const calls: Call[] = [];
  const api: ApiClient = {
    get: <T>(path: string) => {
      calls.push({ method: 'GET', path });
      const handler = routes[`GET ${path}`];
      if (!handler) return Promise.reject(new ApiError(404, 'NOT_FOUND', 'Not found.'));
      try {
        return Promise.resolve(handler() as T);
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
    post: <T>(path: string, body: unknown) => {
      calls.push({ method: 'POST', path, body });
      const handler = routes[`POST ${path}`];
      if (!handler) return Promise.reject(new ApiError(404, 'NOT_FOUND', 'Not found.'));
      try {
        return Promise.resolve(handler(body) as T);
      } catch (error) {
        return Promise.reject(error instanceof Error ? error : new Error(String(error)));
      }
    },
  };
  return { api, calls };
}

const request = (over: Record<string, unknown> = {}) => ({
  id: 'r1',
  key: 'TK-1',
  title: 'Coupon total is wrong at checkout',
  description: 'The total ignores the coupon.',
  type: 'bug',
  priority: 'high',
  status: 'in_progress',
  internal: false,
  assignees: [{ id: ME, name: 'Neha Gupta' }],
  dueDate: '2026-12-30',
  meeting: { id: 'm1', title: '19 Dec demo', date: '2026-12-19' },
  createdBy: { id: 'someone', name: 'Fatima Ali' },
  doneWhen: ['The total includes the coupon'],
  version: 3,
  ...over,
});

const project = {
  id: PROJECT,
  name: 'Shopkart',
  workspace: { id: 'w', name: 'Verma Digital' },
  role: 'developer',
};

let client: Client;
let calls: Call[];

async function connect(routes: Record<string, (body?: unknown) => unknown>) {
  const fake = fakeApi(routes);
  calls = fake.calls;
  const server = createTeevrakaryaServer(fake.api, {
    webUrl: 'https://teevrakarya.example',
    pollMs: 5,
    waitMs: 200,
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  client = new Client({ name: 'test-client', version: '1.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
}

const call = async (name: string, args: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: args })) as CallToolResult;
const textOf = (result: CallToolResult) =>
  result.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');

const baseRoutes = {
  'GET /projects': () => ({ projects: [project] }),
  'GET /me': () => ({ user: { id: ME, name: 'Neha Gupta' } }),
};

afterEach(async () => {
  await client.close();
});

describe('tools', () => {
  beforeEach(async () => {
    await connect({
      ...baseRoutes,
      [`GET /projects/${PROJECT}/requests`]: () => ({
        requests: [
          request(),
          request({ id: 'r2', key: 'TK-2', title: 'Someone else’s task', assignees: [] }),
          request({ id: 'r3', key: 'TK-3', title: 'Already finished', status: 'done' }),
        ],
      }),
      [`GET /projects/${PROJECT}/requests/TK-1`]: () => ({ request: request() }),
      [`GET /projects/${PROJECT}/requests/TK-1/comments`]: () => ({
        comments: [
          {
            id: 'c1',
            body: 'Cart reducer bug',
            visibility: 'team',
            deleted: false,
            author: { name: 'Ravi' },
          },
          { id: 'c2', body: '', visibility: 'shared', deleted: true, author: null },
        ],
      }),
      [`GET /projects/${PROJECT}/requests/TK-1/code`]: () => ({
        progress: [],
        links: [
          {
            kind: 'commit',
            shortRef: 'a1b2c3d',
            state: 'linked',
            title: 'Fix coupon rounding',
            repository: { label: 'Web app' },
          },
        ],
      }),
      [`POST /projects/${PROJECT}/requests/TK-1/move`]: (body) => ({
        request: request({ status: (body as { status: string }).status }),
      }),
      [`POST /projects/${PROJECT}/requests/TK-1/comments`]: () => ({ comment: { id: 'new' } }),
      [`GET /projects/${PROJECT}/repositories`]: () => ({
        repositories: [
          { id: 'repo1', label: 'Web app', fullName: 'acme/web', disconnectedAt: null },
          {
            id: 'repo2',
            label: 'Old',
            fullName: 'acme/old',
            disconnectedAt: '2026-12-01T00:00:00Z',
          },
        ],
      }),
      [`POST /projects/${PROJECT}/requests/TK-1/code`]: () => ({ progress: [] }),
    });
  });

  it('lists every tool, with write tools marked as changing things', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).sort()).toEqual([
      'add_comment',
      'draft_requests_from_notes',
      'get_progress',
      'get_request',
      'link_commit',
      'list_my_requests',
      'list_projects',
      'update_status',
      'write_daily_report',
    ]);
    const readOnly = (name: string) =>
      tools.find((tool) => tool.name === name)?.annotations?.readOnlyHint;
    expect(readOnly('get_request')).toBe(true);
    expect(readOnly('update_status')).toBe(false);
    expect(readOnly('add_comment')).toBe(false);
    expect(readOnly('link_commit')).toBe(false);
    expect(readOnly('draft_requests_from_notes')).toBe(false);
  });

  it('lists projects with roles and ids', async () => {
    expect(textOf(await call('list_projects'))).toContain(
      `Shopkart (Verma Digital) · your role: Developer · id: ${PROJECT}`,
    );
  });

  it('lists open work assigned to me, using my only project automatically', async () => {
    const text = textOf(await call('list_my_requests'));
    expect(text).toContain(
      'TK-1 · In progress · High priority · Coupon total is wrong at checkout',
    );
    expect(text).not.toContain('TK-2');
    expect(text).not.toContain('TK-3');
    expect(textOf(await call('list_my_requests', { includeDone: true }))).toContain('TK-3');
  });

  it('gets a request with checks, readable comments, linked code and a link', async () => {
    const text = textOf(await call('get_request', { key: 'tk-1' }));
    expect(text).toContain('TK-1: Coupon total is wrong at checkout');
    expect(text).toContain('- The total includes the coupon');
    expect(text).toContain('Ravi (team only): Cart reducer bug');
    expect(text).toContain('Web app commit a1b2c3d (linked): Fix coupon rounding');
    expect(text).toContain('https://teevrakarya.example/app/projects/');
  });

  it('moves a request using its current version', async () => {
    const result = await call('update_status', { key: 'TK-1', status: 'in_review' });
    expect(textOf(result)).toBe('TK-1 is now In review.');
    expect(calls.find((item) => item.path.endsWith('/move'))?.body).toEqual({
      version: 3,
      status: 'in_review',
    });
  });

  it('comments shared by default, team-only when asked', async () => {
    await call('add_comment', { key: 'TK-1', body: 'Fixed on staging' });
    await call('add_comment', { key: 'TK-1', body: 'Check the reducer', teamOnly: true });
    const bodies = calls.filter(
      (item) => item.path.endsWith('/comments') && item.method === 'POST',
    );
    expect(bodies.map((item) => item.body)).toEqual([
      { body: 'Fixed on staging', visibility: 'shared' },
      { body: 'Check the reducer', visibility: 'team' },
    ]);
  });

  it('links commits and pull requests in connected repositories only', async () => {
    expect(
      textOf(await call('link_commit', { key: 'TK-1', repository: 'web app', ref: '#42' })),
    ).toContain('Pull request #42 in Web app is now linked to TK-1.');
    expect(calls.at(-1)?.body).toEqual({ repositoryId: 'repo1', kind: 'pull_request', ref: '#42' });
    await call('link_commit', { key: 'TK-1', repository: 'acme/web', ref: 'a1b2c3d4' });
    expect(calls.at(-1)?.body).toMatchObject({ kind: 'commit', ref: 'a1b2c3d4' });
    const missing = await call('link_commit', { key: 'TK-1', repository: 'Old', ref: '#1' });
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toContain('Connected: Web app (acme/web)');
  });

  it('rejects bad input before calling the API', async () => {
    const result = await call('get_request', { key: 'not a key' });
    expect(result.isError).toBe(true);
    expect(calls.some((item) => item.path.includes('not a key'))).toBe(false);
  });
});

describe('errors and background work', () => {
  it('explains refusals from the API (role or token scope)', async () => {
    await connect({
      ...baseRoutes,
      [`GET /projects/${PROJECT}/requests/TK-1`]: () => ({ request: request() }),
      [`POST /projects/${PROJECT}/requests/TK-1/move`]: () => {
        throw new ApiError(403, 'FORBIDDEN', 'This token is read-only.');
      },
    });
    const result = await call('update_status', { key: 'TK-1', status: 'done' });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain('This token is read-only.');
    expect(textOf(result)).toContain('token’s scope');
  });

  it('asks which project when you are in several', async () => {
    await connect({
      'GET /projects': () => ({
        projects: [project, { ...project, id: SECOND, name: 'Second' }],
      }),
    });
    const result = await call('get_progress');
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain(`Second: ${SECOND}`);
  });

  it('turns notes into drafts and waits for them, never creating requests', async () => {
    let reads = 0;
    await connect({
      ...baseRoutes,
      [`POST /projects/${PROJECT}/feedback`]: () => ({ feedback: { id: 'f1', status: 'queued' } }),
      [`GET /projects/${PROJECT}/feedback/f1`]: () => {
        reads += 1;
        return {
          feedback: {
            id: 'f1',
            status: reads < 2 ? 'processing' : 'ready',
            drafts: [
              { type: 'bug', title: 'Logo is blurry', duplicateOf: null },
              { type: 'feature', title: 'Add WhatsApp chat', duplicateOf: { key: 'TK-9' } },
            ],
          },
        };
      },
    });
    const text = textOf(
      await call('draft_requests_from_notes', { notes: '- Logo is blurry\n- Add WhatsApp chat' }),
    );
    expect(text).toContain('2 draft requests:');
    expect(text).toContain('Feature: Add WhatsApp chat (looks like TK-9)');
    expect(text).toContain('Nothing is created yet');
    expect(calls.filter((item) => item.method === 'POST').map((item) => item.path)).toEqual([
      `/projects/${PROJECT}/feedback`,
    ]);
  });

  it('writes the daily report and returns its text', async () => {
    await connect({
      ...baseRoutes,
      [`POST /projects/${PROJECT}/assistant/reports`]: () => ({
        answer: { id: 'a1', status: 'queued' },
      }),
      [`GET /projects/${PROJECT}/assistant/answers/a1`]: () => ({
        answer: {
          id: 'a1',
          status: 'ready',
          answer: '*Shopkart · Today’s priorities*\n• TK-1 Coupon',
        },
      }),
    });
    expect(textOf(await call('write_daily_report', { kind: 'priorities' }))).toContain(
      '• TK-1 Coupon',
    );
  });

  it('offers a summary and today’s report as resources', async () => {
    await connect({
      ...baseRoutes,
      [`GET /projects/${PROJECT}/progress`]: () => ({
        progress: {
          overall: { total: 3, requested: 1, working: 1, done: 1, accepted: 0 },
          meetings: [
            { id: 'm1', title: '19 Dec demo', date: '2026-12-19', total: 2, done: 1, accepted: 0 },
          ],
          attention: [],
          latestRelease: null,
        },
      }),
    });
    const { resourceTemplates } = await client.listResourceTemplates();
    expect(resourceTemplates.map((template) => template.uriTemplate).sort()).toEqual([
      'teevrakarya://projects/{projectId}/report/today',
      'teevrakarya://projects/{projectId}/summary',
    ]);
    const { resources } = await client.listResources();
    expect(resources.map((resource) => resource.uri)).toContain(
      `teevrakarya://projects/${PROJECT}/summary`,
    );
    const read = await client.readResource({ uri: `teevrakarya://projects/${PROJECT}/summary` });
    const first = read.contents[0];
    expect(first && 'text' in first ? first.text : '').toContain(
      '19 Dec demo (19 Dec 2026): 1 of 2 done',
    );
  });
});

describe('the API client', () => {
  it('sends the token only over HTTPS, except to localhost', () => {
    expect(() => checkBaseUrl('http://teevrakarya.example')).toThrow(/https/);
    expect(checkBaseUrl('http://localhost:4000').hostname).toBe('localhost');
    expect(checkBaseUrl('https://teevrakarya.example').protocol).toBe('https:');
    expect(() => checkBaseUrl('not a url')).toThrow(/valid URL/);
  });

  it('sends the bearer token and turns API errors into readable ones', async () => {
    const seen: { url: string; init: RequestInit }[] = [];
    const fetchImpl: FetchLike = (url, init) => {
      seen.push({ url, init });
      return Promise.resolve(
        new Response(
          JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Request not found.' } }),
          {
            status: 404,
          },
        ),
      );
    };
    const api = createApiClient({
      baseUrl: 'https://teevrakarya.example/',
      token: 'tkp_x',
      fetchImpl,
    });
    await expect(api.get('/projects')).rejects.toMatchObject({
      status: 404,
      message: 'Request not found.',
    });
    expect(seen[0]?.url).toBe('https://teevrakarya.example/api/v1/projects');
    expect((seen[0]?.init.headers as Record<string, string>).Authorization).toBe('Bearer tkp_x');
  });
});
