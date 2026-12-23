import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AuditEvent } from '../src/models/events.model';
import { User } from '../src/models/user.model';
import { Workspace } from '../src/models/workspace.model';
import {
  API,
  PASSWORD,
  authed,
  createAgency,
  createProject,
  createTestContext,
  inviteAndJoin,
  registerAgency,
  type TestContext,
} from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => {
  await ctx.close();
});

describe('download my data (DPDP)', () => {
  it('exports a JSON file with my profile, roles and activity, and no secrets', async () => {
    const owner = await createAgency(ctx);
    await createProject(ctx, owner);
    const res = await authed(ctx, owner.token).get(`${API}/me/export`).expect(200);
    expect(res.headers['content-disposition']).toMatch(
      /attachment; filename="teevrakarya-my-data-/,
    );
    expect(res.body.profile.email).toBe(owner.email);
    expect(res.body.workspaces).toEqual([expect.objectContaining({ role: 'owner' })]);
    expect(res.body.projects).toEqual([
      expect.objectContaining({ project: 'Acme Web', role: 'project_manager' }),
    ]);
    expect(res.body.activity.map((a: { action: string }) => a.action)).toContain('user.registered');
    const text = JSON.stringify(res.body);
    expect(text).not.toContain('argon2');
    expect(text).not.toMatch(/tokenHash|passwordHash/);
  });
});

describe('delete my account (DPDP)', () => {
  it('asks the owner of a shared workspace to hand over ownership first', async () => {
    const owner = await createAgency(ctx);
    const projectId = await createProject(ctx, owner);
    await inviteAndJoin(ctx, owner, projectId, 'developer');
    const res = await authed(ctx, owner.token)
      .post(`${API}/me/delete`)
      .send({ confirmEmail: owner.email, password: PASSWORD });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('TRANSFER_OWNERSHIP_REQUIRED');
    expect(res.body.error.details.workspaces[0].name).toBe('Verma Digital');
  });

  it('checks the typed email and the password', async () => {
    const agency = await registerAgency(ctx);
    const wrongEmail = await authed(ctx, agency.token)
      .post(`${API}/me/delete`)
      .send({ confirmEmail: 'x@example.com', password: PASSWORD });
    expect(wrongEmail.body.error.fieldErrors.confirmEmail).toBeDefined();
    const wrongPassword = await authed(ctx, agency.token)
      .post(`${API}/me/delete`)
      .send({ confirmEmail: agency.email, password: 'Wr0ngPassword!' });
    expect(wrongPassword.body.error.fieldErrors.password).toBeDefined();
  });

  it('wipes personal data, ends sessions and keeps history as "Deleted user"', async () => {
    const owner = await createAgency(ctx);
    await createProject(ctx, owner);
    await authed(ctx, owner.token)
      .post(`${API}/me/delete`)
      .send({ confirmEmail: owner.email, password: PASSWORD })
      .expect(204);

    await authed(ctx, owner.token).get(`${API}/me`).expect(401);
    await request(ctx.app)
      .post(`${API}/auth/login`)
      .send({ email: owner.email, password: PASSWORD })
      .expect(401);

    const stored = await User.findById(owner.user.id);
    expect(stored).toMatchObject({
      name: 'Deleted user',
      phoneE164: null,
      passwordHash: null,
      googleId: null,
    });
    expect(stored?.email).not.toBe(owner.email);
    expect(stored?.deletedAt).toBeInstanceOf(Date);
    expect(await Workspace.exists({ _id: owner.workspaceId })).toBeNull();
    expect(
      await AuditEvent.exists({ actorId: owner.user.id, action: 'user.registered' }),
    ).toBeTruthy();

    // The email is free again.
    await registerAgency(ctx, { email: owner.email });
  });

  it('a deleted member disappears from the project member list', async () => {
    const owner = await createAgency(ctx);
    const projectId = await createProject(ctx, owner);
    const developer = await inviteAndJoin(ctx, owner, projectId, 'developer');
    await authed(ctx, developer.token)
      .post(`${API}/me/delete`)
      .send({ confirmEmail: developer.email, password: PASSWORD })
      .expect(204);
    const members = await authed(ctx, owner.token)
      .get(`${API}/projects/${projectId}/members`)
      .expect(200);
    expect(members.body.members.map((m: { userId: string }) => m.userId)).not.toContain(
      developer.user.id,
    );
  });
});

describe('audit log', () => {
  it('records changes with before and after values', async () => {
    const owner = await createAgency(ctx);
    const projectId = await createProject(ctx, owner);
    await authed(ctx, owner.token)
      .patch(`${API}/projects/${projectId}`)
      .send({ name: 'Renamed' })
      .expect(200);
    const event = await AuditEvent.findOne({ projectId, action: 'project.updated' });
    expect(event).toMatchObject({
      before: { name: 'Acme Web' },
      after: { name: 'Renamed' },
      via: 'web',
    });
  });

  it('is append-only', async () => {
    const event = await AuditEvent.findOne();
    expect(event).not.toBeNull();
    await expect(AuditEvent.updateOne({}, { $set: { action: 'tampered' } })).rejects.toThrow(
      /append-only/,
    );
    await expect(AuditEvent.deleteMany({})).rejects.toThrow(/append-only/);
    await expect(AuditEvent.findOneAndDelete({})).rejects.toThrow(/append-only/);
    if (event) {
      event.action = 'tampered';
      await expect(event.save()).rejects.toThrow(/append-only/);
    }
  });
});
