import { PROJECT_ROLES, type ProjectRole } from '@teevrakarya/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  API,
  authed,
  createAgency,
  createTeam,
  createTestContext,
  type Team,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let team: Team;
beforeAll(async () => {
  ctx = await createTestContext();
  team = await createTeam(ctx);
  await authed(ctx, team.owner.token)
    .patch(`${API}/projects/${team.projectId}`)
    .send({ budgetStatus: 'at_risk' })
    .expect(200);
});
afterAll(async () => {
  await ctx.close();
});

const projectUrl = () => `${API}/projects/${team.projectId}`;

describe('row: see requests, board and progress', () => {
  it.each(PROJECT_ROLES)('%s can open the project with the right role', async (role) => {
    const res = await authed(ctx, team[role].token).get(projectUrl()).expect(200);
    expect(res.body.project.role).toBe(role);
    expect(res.body.project.permissions).toContain('project.view');
  });

  it('the workspace owner manages the project as project manager', async () => {
    const res = await authed(ctx, team.owner.token).get(projectUrl()).expect(200);
    expect(res.body.project).toMatchObject({ role: 'project_manager', access: 'workspace_admin' });
  });
});

describe('row: see estimates, budget and change cost', () => {
  const allowed: ProjectRole[] = ['project_manager', 'client_owner'];

  it.each(PROJECT_ROLES)(
    '%s gets budget fields only if allowed (stripped by the API)',
    async (role) => {
      const single = await authed(ctx, team[role].token).get(projectUrl()).expect(200);
      const list = await authed(ctx, team[role].token).get(`${API}/projects`).expect(200);
      const inList = list.body.projects.find((p: { id: string }) => p.id === team.projectId);
      if (allowed.includes(role)) {
        expect(single.body.project.budgetStatus).toBe('at_risk');
        expect(inList.budgetStatus).toBe('at_risk');
      } else {
        expect(single.body.project).not.toHaveProperty('budgetStatus');
        expect(inList).not.toHaveProperty('budgetStatus');
        expect(JSON.stringify(single.body)).not.toContain('at_risk');
      }
    },
  );

  it('only the project manager may change it; the client owner sees but cannot edit', async () => {
    for (const role of ['client_owner', 'tech_lead', 'developer', 'client_member'] as const) {
      const res = await authed(ctx, team[role].token)
        .patch(projectUrl())
        .send({ budgetStatus: 'over' });
      expect(res.status, role).toBe(403);
    }
    const res = await authed(ctx, team.project_manager.token)
      .patch(projectUrl())
      .send({ budgetStatus: 'on_track' })
      .expect(200);
    expect(res.body.project.budgetStatus).toBe('on_track');
    await authed(ctx, team.owner.token)
      .patch(projectUrl())
      .send({ budgetStatus: 'at_risk' })
      .expect(200);
  });
});

describe('editing project details', () => {
  it('only project managers rename the project', async () => {
    for (const role of ['tech_lead', 'developer', 'client_owner', 'client_member'] as const) {
      await authed(ctx, team[role].token).patch(projectUrl()).send({ name: 'Renamed' }).expect(403);
    }
    const res = await authed(ctx, team.project_manager.token)
      .patch(projectUrl())
      .send({ name: 'Acme Web v2', description: 'Second phase' })
      .expect(200);
    expect(res.body.project).toMatchObject({ name: 'Acme Web v2', description: 'Second phase' });
  });
});

describe('members list', () => {
  it('the team sees emails; clients see names and roles only', async () => {
    for (const role of ['project_manager', 'tech_lead', 'developer'] as const) {
      const res = await authed(ctx, team[role].token).get(`${projectUrl()}/members`).expect(200);
      expect(
        res.body.members.every((m: { email?: string }) => typeof m.email === 'string'),
        role,
      ).toBe(true);
    }
    for (const role of ['client_owner', 'client_member'] as const) {
      const res = await authed(ctx, team[role].token).get(`${projectUrl()}/members`).expect(200);
      expect(res.body.members.length).toBeGreaterThanOrEqual(6);
      expect(
        res.body.members.some((m: object) => 'email' in m),
        role,
      ).toBe(false);
      expect(JSON.stringify(res.body)).not.toContain('@example.com');
    }
  });

  it('lists the workspace owner as a project manager managed through the workspace', async () => {
    const res = await authed(ctx, team.developer.token).get(`${projectUrl()}/members`).expect(200);
    const owner = res.body.members.find((m: { userId: string }) => m.userId === team.owner.user.id);
    expect(owner).toMatchObject({
      role: 'project_manager',
      source: 'workspace_admin',
      canManage: false,
    });
  });
});

describe('managing members follows invite rights', () => {
  it('tech leads manage developers only; clients manage client members only', async () => {
    const fresh = await createTeam(ctx);
    const members = `${API}/projects/${fresh.projectId}/members`;

    await authed(ctx, fresh.tech_lead.token)
      .patch(`${members}/${fresh.developer.user.id}`)
      .send({ role: 'tech_lead' })
      .expect(403);
    await authed(ctx, fresh.tech_lead.token)
      .delete(`${members}/${fresh.client_member.user.id}`)
      .expect(403);
    await authed(ctx, fresh.developer.token)
      .delete(`${members}/${fresh.client_member.user.id}`)
      .expect(403);
    await authed(ctx, fresh.client_member.token)
      .delete(`${members}/${fresh.client_owner.user.id}`)
      .expect(403);

    await authed(ctx, fresh.client_owner.token)
      .delete(`${members}/${fresh.client_member.user.id}`)
      .expect(204);
    await authed(ctx, fresh.project_manager.token)
      .patch(`${members}/${fresh.developer.user.id}`)
      .send({ role: 'tech_lead' })
      .expect(204);
    await authed(ctx, fresh.project_manager.token)
      .patch(`${members}/${fresh.project_manager.user.id}`)
      .send({ role: 'developer' })
      .expect(403);
  });

  it('a removed developer loses access at once, with the same still-valid token', async () => {
    const fresh = await createTeam(ctx);
    await authed(ctx, fresh.developer.token).get(`${API}/projects/${fresh.projectId}`).expect(200);
    await authed(ctx, fresh.project_manager.token)
      .delete(`${API}/projects/${fresh.projectId}/members/${fresh.developer.user.id}`)
      .expect(204);
    await authed(ctx, fresh.developer.token).get(`${API}/projects/${fresh.projectId}`).expect(404);
  });

  it('anyone can leave a project', async () => {
    const fresh = await createTeam(ctx);
    await authed(ctx, fresh.client_member.token)
      .delete(`${API}/projects/${fresh.projectId}/members/${fresh.client_member.user.id}`)
      .expect(204);
    await authed(ctx, fresh.client_member.token)
      .get(`${API}/projects/${fresh.projectId}`)
      .expect(404);
  });
});

describe('outsiders', () => {
  it('get 404 for the project and everything inside it', async () => {
    const stranger = await createAgency(ctx);
    await authed(ctx, stranger.token).get(projectUrl()).expect(404);
    await authed(ctx, stranger.token).get(`${projectUrl()}/members`).expect(404);
    await authed(ctx, stranger.token).get(`${projectUrl()}/invites`).expect(404);
    await authed(ctx, stranger.token)
      .post(`${projectUrl()}/invites`)
      .send({ email: 'x@example.com', role: 'developer' })
      .expect(404);
    await authed(ctx, stranger.token)
      .delete(`${projectUrl()}/members/${team.developer.user.id}`)
      .expect(404);
  });
});
