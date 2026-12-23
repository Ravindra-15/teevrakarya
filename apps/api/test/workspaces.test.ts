import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  API,
  authed,
  createAgency,
  createProject,
  createTestContext,
  inviteAndJoin,
  type TestContext,
} from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => {
  await ctx.close();
});

describe('workspace roles', () => {
  it('owners and admins create projects; members cannot', async () => {
    const owner = await createAgency(ctx);
    const projectId = await createProject(ctx, owner);
    const developer = await inviteAndJoin(ctx, owner, projectId, 'developer');

    const blocked = await authed(ctx, developer.token)
      .post(`${API}/workspaces/${owner.workspaceId}/projects`)
      .send({ name: 'Side project' });
    expect(blocked.status).toBe(403);

    await authed(ctx, owner.token)
      .patch(`${API}/workspaces/${owner.workspaceId}/members/${developer.user.id}`)
      .send({ role: 'admin' })
      .expect(204);
    await authed(ctx, developer.token)
      .post(`${API}/workspaces/${owner.workspaceId}/projects`)
      .send({ name: 'Side project' })
      .expect(201);
  });

  it('members see only their projects; owners and admins see all', async () => {
    const owner = await createAgency(ctx);
    const first = await createProject(ctx, owner, 'First');
    const second = await createProject(ctx, owner, 'Second');
    const developer = await inviteAndJoin(ctx, owner, first, 'developer');

    const mine = await authed(ctx, developer.token)
      .get(`${API}/workspaces/${owner.workspaceId}/projects`)
      .expect(200);
    expect(mine.body.projects.map((p: { id: string }) => p.id)).toEqual([first]);
    await authed(ctx, developer.token).get(`${API}/projects/${second}`).expect(404);

    const all = await authed(ctx, owner.token)
      .get(`${API}/workspaces/${owner.workspaceId}/projects`)
      .expect(200);
    expect(all.body.projects).toHaveLength(2);
  });

  it('team members join the workspace; clients never do', async () => {
    const owner = await createAgency(ctx);
    const projectId = await createProject(ctx, owner);
    const developer = await inviteAndJoin(ctx, owner, projectId, 'developer');
    const client = await inviteAndJoin(ctx, owner, projectId, 'client_owner');

    const devWorkspaces = await authed(ctx, developer.token).get(`${API}/workspaces`).expect(200);
    expect(devWorkspaces.body.workspaces).toEqual([
      expect.objectContaining({ id: owner.workspaceId, role: 'member' }),
    ]);

    const clientWorkspaces = await authed(ctx, client.token).get(`${API}/workspaces`).expect(200);
    expect(clientWorkspaces.body.workspaces).toEqual([]);
    await authed(ctx, client.token).get(`${API}/workspaces/${owner.workspaceId}`).expect(404);
    await authed(ctx, client.token)
      .get(`${API}/workspaces/${owner.workspaceId}/members`)
      .expect(404);

    const clientProjects = await authed(ctx, client.token).get(`${API}/projects`).expect(200);
    expect(clientProjects.body.projects.map((p: { id: string }) => p.id)).toEqual([projectId]);
  });

  it('only the owner changes roles; admins remove members but not admins or the owner', async () => {
    const owner = await createAgency(ctx);
    const projectId = await createProject(ctx, owner);
    const admin = await inviteAndJoin(ctx, owner, projectId, 'tech_lead');
    const member = await inviteAndJoin(ctx, owner, projectId, 'developer');
    const ws = `${API}/workspaces/${owner.workspaceId}`;
    await authed(ctx, owner.token)
      .patch(`${ws}/members/${admin.user.id}`)
      .send({ role: 'admin' })
      .expect(204);

    await authed(ctx, admin.token)
      .patch(`${ws}/members/${member.user.id}`)
      .send({ role: 'admin' })
      .expect(403);
    await authed(ctx, admin.token).delete(`${ws}/members/${owner.user.id}`).expect(403);

    await authed(ctx, admin.token).delete(`${ws}/members/${member.user.id}`).expect(204);
    // Removed from the workspace = removed from its projects, immediately.
    await authed(ctx, member.token).get(`${API}/projects/${projectId}`).expect(404);
  });

  it('transfers ownership', async () => {
    const owner = await createAgency(ctx);
    const projectId = await createProject(ctx, owner);
    const next = await inviteAndJoin(ctx, owner, projectId, 'project_manager');
    const ws = `${API}/workspaces/${owner.workspaceId}`;

    await authed(ctx, owner.token)
      .post(`${ws}/transfer-ownership`)
      .send({ userId: next.user.id })
      .expect(204);

    const oldOwner = await authed(ctx, owner.token).get(ws).expect(200);
    expect(oldOwner.body.workspace.role).toBe('admin');
    const newOwner = await authed(ctx, next.token).get(ws).expect(200);
    expect(newOwner.body.workspace.role).toBe('owner');
    await authed(ctx, owner.token)
      .patch(`${ws}/members/${next.user.id}`)
      .send({ role: 'member' })
      .expect(403);
  });

  it('the owner cannot leave; others can', async () => {
    const owner = await createAgency(ctx);
    const projectId = await createProject(ctx, owner);
    const developer = await inviteAndJoin(ctx, owner, projectId, 'developer');
    const ws = `${API}/workspaces/${owner.workspaceId}`;

    await authed(ctx, owner.token).post(`${ws}/leave`).expect(403);
    await authed(ctx, developer.token).post(`${ws}/leave`).expect(204);
    await authed(ctx, developer.token).get(`${API}/projects/${projectId}`).expect(404);
  });
});

describe('India rules when an invited user creates a workspace', () => {
  it('needs an Indian mobile, then turns the account into an agency account', async () => {
    const owner = await createAgency(ctx);
    const projectId = await createProject(ctx, owner);
    const client = await inviteAndJoin(ctx, owner, projectId, 'client_owner', {
      phone: '+971501234567',
      timezone: 'Asia/Dubai',
    });

    const missing = await authed(ctx, client.token)
      .post(`${API}/workspaces`)
      .send({ name: 'My Agency' });
    expect(missing.status).toBe(400);
    expect(missing.body.error.code).toBe('INDIA_ONLY');

    const foreign = await authed(ctx, client.token)
      .post(`${API}/workspaces`)
      .send({ name: 'My Agency', phone: '+971501234567' });
    expect(foreign.body.error.code).toBe('INDIA_ONLY');

    await authed(ctx, client.token)
      .post(`${API}/workspaces`)
      .send({ name: 'My Agency', phone: '9876501234' })
      .expect(201);
    const me = await authed(ctx, client.token).get(`${API}/me`).expect(200);
    expect(me.body.user).toMatchObject({
      accountType: 'agency',
      country: 'IN',
      phone: '+919876501234',
    });
  });
});

describe('isolation between agencies', () => {
  it('returns 404, never 403, for another agency’s workspace and projects', async () => {
    const a = await createAgency(ctx);
    const b = await createAgency(ctx);
    const projectId = await createProject(ctx, a);

    for (const path of [
      `/workspaces/${a.workspaceId}`,
      `/workspaces/${a.workspaceId}/members`,
      `/workspaces/${a.workspaceId}/projects`,
      `/projects/${projectId}`,
      `/projects/${projectId}/members`,
      `/projects/${projectId}/invites`,
      '/projects/not-an-id',
    ]) {
      const res = await authed(ctx, b.token).get(`${API}${path}`);
      expect(res.status, path).toBe(404);
    }
    await authed(ctx, b.token)
      .patch(`${API}/projects/${projectId}`)
      .send({ name: 'Hijacked' })
      .expect(404);
    await authed(ctx, b.token)
      .post(`${API}/workspaces/${a.workspaceId}/projects`)
      .send({ name: 'Sneaky' })
      .expect(404);
  });
});
