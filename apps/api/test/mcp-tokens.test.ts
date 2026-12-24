import type { McpCallDto, McpTokenCreatedDto, McpTokenDto, RequestDto } from '@teevrakarya/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditEvent } from '../src/models/events.model';
import { McpToken } from '../src/models/mcp.model';
import {
  API,
  PASSWORD,
  authed,
  createProject,
  createTeam,
  createTestContext,
  type Actor,
  type Team,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let team: Team;
let other: Team;
let secondProjectId = '';

type Who = Actor | Team['owner'];
const projectUrl = (projectId = team.projectId) => `${API}/projects/${projectId}`;

async function createToken(who: Who, body: Record<string, unknown>) {
  const res = await authed(ctx, who.token).post(`${API}/me/mcp-tokens`).send(body);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body as McpTokenCreatedDto;
}

/** Calls the API the way the MCP server does: with the personal access token. */
const withToken = (token: string) => ({
  get: (url: string) => request(ctx.app).get(url).set('Authorization', `Bearer ${token}`),
  post: (url: string) => request(ctx.app).post(url).set('Authorization', `Bearer ${token}`),
  patch: (url: string) => request(ctx.app).patch(url).set('Authorization', `Bearer ${token}`),
  delete: (url: string) => request(ctx.app).delete(url).set('Authorization', `Bearer ${token}`),
});

async function newRequest(who: Who, title: string) {
  const res = await authed(ctx, who.token)
    .post(`${projectUrl()}/requests`)
    .send({ title, type: 'feature' })
    .expect(201);
  return res.body.request as RequestDto;
}

beforeAll(async () => {
  ctx = await createTestContext();
  team = await createTeam(ctx);
  other = await createTeam(ctx);
  secondProjectId = await createProject(ctx, team.owner, 'Second project');
}, 60_000);

afterAll(async () => {
  await ctx.close();
});

describe('creating personal access tokens', () => {
  it('shows the token once and keeps only a hash', async () => {
    const created = await createToken(team.developer, { name: 'Claude Desktop', scope: 'read' });
    expect(created.token).toMatch(/^tkp_[A-Za-z0-9_-]{43}$/);
    expect(created.mcpToken).toMatchObject({
      name: 'Claude Desktop',
      scope: 'read',
      status: 'active',
    });
    expect(created.mcpToken.hint).toBe(`${created.token.slice(0, 8)}…`);
    const stored = await McpToken.findById(created.mcpToken.id).lean();
    expect(JSON.stringify(stored)).not.toContain(created.token);
    // 30 days.
    const days = (Date.parse(created.mcpToken.expiresAt) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    const list = (await authed(ctx, team.developer.token).get(`${API}/me/mcp-tokens`).expect(200))
      .body.tokens as McpTokenDto[];
    expect(JSON.stringify(list)).not.toContain(created.token);
  });

  it('can be limited to projects you are in, never to others (404)', async () => {
    await authed(ctx, team.developer.token)
      .post(`${API}/me/mcp-tokens`)
      .send({ name: 'Elsewhere', scope: 'read', projectIds: [other.projectId] })
      .expect(404);
  });

  it('allows ten active tokens at most', async () => {
    for (let index = 0; index < 10; index += 1) {
      await createToken(team.client_member, { name: `Token ${index}`, scope: 'read' });
    }
    await authed(ctx, team.client_member.token)
      .post(`${API}/me/mcp-tokens`)
      .send({ name: 'One too many', scope: 'read' })
      .expect(400);
  });
});

describe('what a token may do', () => {
  let read = '';
  let write = '';
  let key = '';

  beforeAll(async () => {
    read = (await createToken(team.project_manager, { name: 'Read', scope: 'read' })).token;
    write = (await createToken(team.project_manager, { name: 'Write', scope: 'write' })).token;
    key = (await newRequest(team.client_owner, 'Coupon total is wrong')).key;
  });

  it('reads projects, requests, comments and progress', async () => {
    const projects = await withToken(read).get(`${API}/projects`).expect(200);
    expect((projects.body.projects as { id: string }[]).map((p) => p.id)).toContain(team.projectId);
    await withToken(read).get(`${projectUrl()}/requests`).expect(200);
    await withToken(read).get(`${projectUrl()}/requests/${key}`).expect(200);
    await withToken(read).get(`${projectUrl()}/requests/${key}/comments`).expect(200);
    await withToken(read).get(`${projectUrl()}/progress`).expect(200);
    await withToken(read).get(`${API}/me`).expect(200);
  });

  it('can never manage accounts, sessions, tokens, invites or settings', async () => {
    for (const token of [read, write]) {
      const client = withToken(token);
      await client.get(`${API}/me/mcp-tokens`).expect(403);
      await client
        .post(`${API}/me/mcp-tokens`)
        .send({ name: 'Sneaky', scope: 'write' })
        .expect(403);
      await client
        .post(`${API}/me/change-password`)
        .send({ currentPassword: PASSWORD, newPassword: 'An0therStrongPass!' })
        .expect(403);
      await client.post(`${API}/me/logout-all`).expect(403);
      await client.get(`${API}/me/export`).expect(403);
      await client.get(`${API}/workspaces`).expect(403);
      await client.patch(`${projectUrl()}`).send({ name: 'Renamed' }).expect(403);
      await client
        .post(`${projectUrl()}/invites`)
        .send({ email: 'someone@example.com', role: 'developer' })
        .expect(403);
      await client
        .post(`${projectUrl()}/release-notes`)
        .send({ from: '2026-12-01', to: '2026-12-20' })
        .expect(403);
    }
  });

  it('a read-only token cannot change anything, but can write a daily report', async () => {
    const current = (await withToken(read).get(`${projectUrl()}/requests/${key}`)).body
      .request as RequestDto;
    await withToken(read)
      .post(`${projectUrl()}/requests/${key}/move`)
      .send({ version: current.version, status: 'approved' })
      .expect(403);
    await withToken(read)
      .post(`${projectUrl()}/requests/${key}/comments`)
      .send({ body: 'Hello', visibility: 'shared' })
      .expect(403);
    await withToken(read)
      .post(`${projectUrl()}/assistant/reports`)
      .send({ kind: 'priorities' })
      .expect(201);
  });

  it('a write token acts as its owner, and the history says "via MCP"', async () => {
    const current = (await withToken(write).get(`${projectUrl()}/requests/${key}`)).body
      .request as RequestDto;
    await withToken(write)
      .post(`${projectUrl()}/requests/${key}/move`)
      .send({ version: current.version, status: 'approved' })
      .expect(200);
    await withToken(write)
      .post(`${projectUrl()}/requests/${key}/comments`)
      .send({ body: 'Approved from my assistant', visibility: 'shared' })
      .expect(201);
    const moved = await AuditEvent.findOne({ action: 'request.approved', targetLabel: key });
    expect(moved).toMatchObject({ via: 'mcp' });
    expect(moved?.actorId?.toString()).toBe(team.project_manager.user.id);
  });

  it('never has more rights than its owner', async () => {
    const clientWrite = (await createToken(team.client_owner, { name: 'Client', scope: 'write' }))
      .token;
    const current = (await withToken(clientWrite).get(`${projectUrl()}/requests/${key}`)).body
      .request as RequestDto;
    // The client owner cannot move approved work, with or without a token.
    await withToken(clientWrite)
      .post(`${projectUrl()}/requests/${key}/move`)
      .send({ version: current.version, status: 'in_progress' })
      .expect(403);
    // Nor see another team's project.
    await withToken(clientWrite)
      .get(`${projectUrl(other.projectId)}/requests`)
      .expect(404);
  });

  it('a token limited to one project sees only that project', async () => {
    const limited = (
      await createToken(team.owner, {
        name: 'Only the shop',
        scope: 'read',
        projectIds: [team.projectId],
      })
    ).token;
    const projects = (await withToken(limited).get(`${API}/projects`).expect(200)).body
      .projects as { id: string }[];
    expect(projects.map((project) => project.id)).toEqual([team.projectId]);
    await withToken(limited)
      .get(`${projectUrl(secondProjectId)}/requests`)
      .expect(404);
    // The owner's unlimited token still reaches both projects.
    const all = (await createToken(team.owner, { name: 'Everything', scope: 'read' })).token;
    await withToken(all)
      .get(`${projectUrl(secondProjectId)}/requests`)
      .expect(200);
  });

  it('records every call for the owner to see', async () => {
    const [token] = (await authed(ctx, team.project_manager.token).get(`${API}/me/mcp-tokens`)).body
      .tokens as McpTokenDto[];
    const writeToken = (
      (await authed(ctx, team.project_manager.token).get(`${API}/me/mcp-tokens`)).body
        .tokens as McpTokenDto[]
    ).find((item) => item.name === 'Write');
    const calls = (
      await authed(ctx, team.project_manager.token)
        .get(`${API}/me/mcp-tokens/${writeToken?.id ?? ''}/calls`)
        .expect(200)
    ).body.calls as McpCallDto[];
    expect(calls.some((call) => call.method === 'POST' && call.path.endsWith('/move'))).toBe(true);
    expect(calls.some((call) => call.status === 403)).toBe(true);
    // Someone else's token is not found.
    await authed(ctx, team.developer.token)
      .get(`${API}/me/mcp-tokens/${token?.id ?? ''}/calls`)
      .expect(404);
  });
});

describe('ending tokens', () => {
  it('a revoked token stops working at once', async () => {
    const created = await createToken(team.tech_lead, { name: 'Laptop', scope: 'read' });
    await withToken(created.token).get(`${API}/projects`).expect(200);
    await authed(ctx, team.tech_lead.token)
      .delete(`${API}/me/mcp-tokens/${created.mcpToken.id}`)
      .expect(200);
    await withToken(created.token).get(`${API}/projects`).expect(401);
  });

  it('an expired token is refused', async () => {
    const created = await createToken(team.tech_lead, { name: 'Old', scope: 'read' });
    await McpToken.updateOne(
      { _id: created.mcpToken.id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    await withToken(created.token).get(`${API}/projects`).expect(401);
  });

  it('changing your password ends every token', async () => {
    const created = await createToken(team.tech_lead, { name: 'Desktop', scope: 'read' });
    await authed(ctx, team.tech_lead.token)
      .post(`${API}/me/change-password`)
      .send({ currentPassword: PASSWORD, newPassword: 'Br4ndNewStrongPass!' })
      .expect(200);
    await withToken(created.token).get(`${API}/projects`).expect(401);
  });

  it('made-up or malformed tokens get 401', async () => {
    await withToken(`tkp_${'a'.repeat(43)}`)
      .get(`${API}/projects`)
      .expect(401);
    await withToken('tkp_short').get(`${API}/projects`).expect(401);
  });

  it('each token has its own rate limit', async () => {
    const app = ctx.buildApp({ RATE_LIMIT_MCP: '3' });
    const created = await createToken(team.developer, { name: 'Busy', scope: 'read' });
    for (let index = 0; index < 3; index += 1) {
      await request(app)
        .get(`${API}/projects`)
        .set('Authorization', `Bearer ${created.token}`)
        .expect(200);
    }
    await request(app)
      .get(`${API}/projects`)
      .set('Authorization', `Bearer ${created.token}`)
      .expect(429);
    // The web app is not affected.
    await request(app)
      .get(`${API}/projects`)
      .set('Authorization', `Bearer ${team.developer.token}`)
      .expect(200);
  });

  it('the data export lists tokens, never their secrets', async () => {
    const res = await authed(ctx, team.developer.token).get(`${API}/me/export`).expect(200);
    const text = JSON.stringify(res.body.personalAccessTokens);
    expect(text).toContain('Claude Desktop');
    expect(text).not.toMatch(/tkp_|tokenHash/);
  });
});
