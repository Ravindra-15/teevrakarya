import { PROJECT_ROLES, type ProjectRole } from '@teevrakarya/shared';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SecurityEvent } from '../src/models/events.model';
import { Invite } from '../src/models/invite.model';
import {
  API,
  PASSWORD,
  authed,
  createAgency,
  createProject,
  createTeam,
  createTestContext,
  inviteAndJoin,
  lastEmail,
  tokenFrom,
  uniqueEmail,
  type Team,
  type TestContext,
} from './helpers';

let ctx: TestContext;
let team: Team;
beforeAll(async () => {
  ctx = await createTestContext();
  team = await createTeam(ctx);
});
afterAll(async () => {
  await ctx.close();
});

async function sendInvite(
  token: string,
  projectId: string,
  role: ProjectRole,
  email = uniqueEmail(role),
) {
  const res = await authed(ctx, token)
    .post(`${API}/projects/${projectId}/invites`)
    .send({ email, role });
  return { res, email };
}

const registerVia = (token: string, body: Record<string, unknown> = {}) =>
  request(ctx.app)
    .post(`${API}/invites/${token}/register`)
    .send({
      name: 'New Person',
      password: PASSWORD,
      timezone: 'Asia/Kolkata',
      consent: true,
      ...body,
    });

describe('row: invite people', () => {
  const expected: Record<ProjectRole, ProjectRole[]> = {
    project_manager: [...PROJECT_ROLES],
    tech_lead: ['developer'],
    developer: [],
    client_owner: ['client_member'],
    client_member: [],
  };

  it.each(PROJECT_ROLES)('%s can invite exactly the allowed roles', async (actor) => {
    for (const target of PROJECT_ROLES) {
      const { res } = await sendInvite(team[actor].token, team.projectId, target);
      expect(res.status, `${actor} → ${target}`).toBe(expected[actor].includes(target) ? 201 : 403);
    }
  });

  it('workspace admins invite any role to any project, even ones they are not in', async () => {
    const other = await createProject(ctx, team.owner, 'Other project');
    const admin = await inviteAndJoin(ctx, team.owner, other, 'developer');
    await authed(ctx, team.owner.token)
      .patch(`${API}/workspaces/${team.owner.workspaceId}/members/${admin.user.id}`)
      .send({ role: 'admin' })
      .expect(204);
    const { res } = await sendInvite(admin.token, team.projectId, 'client_owner');
    expect(res.status).toBe(201);
  });

  it('pending invites are listed only for the roles you can manage', async () => {
    const pm = await authed(ctx, team.project_manager.token)
      .get(`${API}/projects/${team.projectId}/invites`)
      .expect(200);
    const roles = new Set(pm.body.invites.map((i: { role: string }) => i.role));
    expect(roles.size).toBeGreaterThan(1);

    const lead = await authed(ctx, team.tech_lead.token)
      .get(`${API}/projects/${team.projectId}/invites`)
      .expect(200);
    expect(lead.body.invites.every((i: { role: string }) => i.role === 'developer')).toBe(true);

    await authed(ctx, team.developer.token)
      .get(`${API}/projects/${team.projectId}/invites`)
      .expect(403);
  });
});

describe('invite links', () => {
  it('never return the token in the API, store only its hash, and email the link', async () => {
    const { res, email } = await sendInvite(
      team.project_manager.token,
      team.projectId,
      'developer',
    );
    expect(JSON.stringify(res.body)).not.toMatch(/token/i);
    const token = tokenFrom(lastEmail(ctx, email, 'invite'));
    expect(token).toMatch(/^[\w-]{43}$/);
    const stored = await Invite.findById(res.body.invite.id);
    expect(stored?.tokenHash).toMatch(/^[a-f0-9]{64}$/);
    expect(stored?.tokenHash).not.toBe(token);
  });

  it('a client abroad signs up with a foreign phone and their own timezone', async () => {
    const { email } = await sendInvite(team.owner.token, team.projectId, 'client_member');
    const token = tokenFrom(lastEmail(ctx, email, 'invite'));

    const preview = await request(ctx.app).get(`${API}/invites/${token}`).expect(200);
    expect(preview.body.invite).toMatchObject({
      projectName: 'Acme Web',
      role: 'client_member',
      accountExists: false,
    });
    expect(preview.body.invite.emailMasked).not.toBe(email);

    const res = await registerVia(token, {
      name: 'John Smith',
      phone: '+44 20 7946 0958',
      timezone: 'Europe/London',
    });
    expect(res.status).toBe(201);
    expect(res.body.projectId).toBe(team.projectId);
    expect(res.body.user).toMatchObject({
      email,
      accountType: 'invited',
      country: 'GB',
      timezone: 'Europe/London',
      emailVerified: true,
    });
  });

  it('are single-use', async () => {
    const { email } = await sendInvite(team.owner.token, team.projectId, 'developer');
    const token = tokenFrom(lastEmail(ctx, email, 'invite'));
    await registerVia(token).expect(201);
    const again = await registerVia(token);
    expect(again.status).toBe(410);
    expect(again.body.error.code).toBe('INVITE_USED');
  });

  it('expire after 7 days', async () => {
    const { res, email } = await sendInvite(team.owner.token, team.projectId, 'developer');
    const token = tokenFrom(lastEmail(ctx, email, 'invite'));
    await Invite.updateOne(
      { _id: res.body.invite.id },
      { $set: { expiresAt: new Date(Date.now() - 1000) } },
    );
    const preview = await request(ctx.app).get(`${API}/invites/${token}`);
    expect(preview.status).toBe(410);
    expect(preview.body.error.code).toBe('INVITE_EXPIRED');
    await registerVia(token).expect(410);
  });

  it('can be cancelled, and resending replaces the old link', async () => {
    const { res, email } = await sendInvite(team.owner.token, team.projectId, 'tech_lead');
    const oldToken = tokenFrom(lastEmail(ctx, email, 'invite'));
    const resent = await authed(ctx, team.owner.token)
      .post(`${API}/projects/${team.projectId}/invites/${res.body.invite.id}/resend`)
      .expect(200);
    const newToken = tokenFrom(lastEmail(ctx, email, 'invite'));
    expect(newToken).not.toBe(oldToken);
    expect((await request(ctx.app).get(`${API}/invites/${oldToken}`)).body.error.code).toBe(
      'INVITE_REVOKED',
    );

    await authed(ctx, team.owner.token)
      .delete(`${API}/projects/${team.projectId}/invites/${resent.body.invite.id}`)
      .expect(204);
    expect((await request(ctx.app).get(`${API}/invites/${newToken}`)).body.error.code).toBe(
      'INVITE_REVOKED',
    );
  });

  it('a forwarded link only works for the invited email', async () => {
    const invited = await createAgency(ctx);
    const stranger = await createAgency(ctx);
    const { email } = await sendInvite(
      team.owner.token,
      team.projectId,
      'developer',
      invited.email,
    );
    expect(email).toBe(invited.email);
    const token = tokenFrom(lastEmail(ctx, invited.email, 'invite'));

    const preview = await request(ctx.app).get(`${API}/invites/${token}`).expect(200);
    expect(preview.body.invite.accountExists).toBe(true);
    const signUp = await registerVia(token);
    expect(signUp.status).toBe(409);
    expect(signUp.body.error.code).toBe('ACCOUNT_EXISTS');

    const forwarded = await authed(ctx, stranger.token).post(`${API}/invites/${token}/accept`);
    expect(forwarded.status).toBe(403);
    expect(forwarded.body.error.code).toBe('INVITE_EMAIL_MISMATCH');
    expect(
      await SecurityEvent.exists({ type: 'invite.email_mismatch', userId: stranger.user.id }),
    ).toBeTruthy();

    const accepted = await authed(ctx, invited.token)
      .post(`${API}/invites/${token}/accept`)
      .expect(200);
    expect(accepted.body.projectId).toBe(team.projectId);
    const project = await authed(ctx, invited.token)
      .get(`${API}/projects/${team.projectId}`)
      .expect(200);
    expect(project.body.project.role).toBe('developer');
  });

  it('cannot invite someone who already has access', async () => {
    const member = await sendInvite(
      team.owner.token,
      team.projectId,
      'developer',
      team.client_owner.email,
    );
    expect(member.res.status).toBe(409);
    expect(member.res.body.error.code).toBe('ALREADY_MEMBER');

    const owner = await sendInvite(
      team.project_manager.token,
      team.projectId,
      'developer',
      team.owner.email,
    );
    expect(owner.res.body.error.code).toBe('ALREADY_MEMBER');
  });

  it('rejects malformed tokens', async () => {
    const res = await request(ctx.app).get(`${API}/invites/short`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('INVITE_INVALID');
  });
});
