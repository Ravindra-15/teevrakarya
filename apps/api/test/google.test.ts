import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  API,
  authed,
  createAgency,
  createProject,
  createTestContext,
  lastEmail,
  registerAgency,
  tokenFrom,
  uniqueEmail,
  type TestContext,
} from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => {
  await ctx.close();
});

const google = (body: Record<string, unknown>) =>
  request(ctx.app).post(`${API}/auth/google`).send(body);
const complete = (body: Record<string, unknown>) =>
  request(ctx.app).post(`${API}/auth/google/complete`).send(body);

describe('Google sign-in', () => {
  it('signs in an existing user and links their Google account by verified email', async () => {
    const agency = await registerAgency(ctx);
    const res = await google({ credential: ctx.google.issue({ email: agency.email }) });
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('signed_in');
    expect(res.body.user).toMatchObject({
      email: agency.email,
      hasGoogle: true,
      emailVerified: true,
    });
    expect(String(res.headers['set-cookie'])).toContain('tk_refresh=');
  });

  it('new agency: stores nothing until the profile step, which needs an Indian mobile', async () => {
    const email = uniqueEmail('google-agency');
    const first = await google({ credential: ctx.google.issue({ email, name: 'Priya Nair' }) });
    expect(first.body).toMatchObject({
      status: 'needs_profile',
      mode: 'agency',
      profile: { email, name: 'Priya Nair' },
    });

    const base = {
      mode: 'agency',
      pendingToken: first.body.pendingToken,
      name: 'Priya Nair',
      agencyName: 'Nair Labs',
      consent: true,
    };
    const foreign = await complete({ ...base, phone: '+44 20 7946 0958' });
    expect(foreign.status).toBe(400);

    const done = await complete({ ...base, phone: '9123456789' });
    expect(done.status).toBe(201);
    expect(done.body.user).toMatchObject({
      email,
      accountType: 'agency',
      country: 'IN',
      emailVerified: true,
      hasPassword: false,
    });
    const workspaces = await authed(ctx, done.body.accessToken).get(`${API}/workspaces`);
    expect(workspaces.body.workspaces).toEqual([
      expect.objectContaining({ name: 'Nair Labs', role: 'owner' }),
    ]);
  });

  it('invited user: phone optional, any country, joins the invited project', async () => {
    const owner = await createAgency(ctx);
    const projectId = await createProject(ctx, owner);
    const email = uniqueEmail('dubai-client');
    await authed(ctx, owner.token)
      .post(`${API}/projects/${projectId}/invites`)
      .send({ email, role: 'client_owner' })
      .expect(201);
    const inviteToken = tokenFrom(lastEmail(ctx, email, 'invite'));

    const first = await google({ credential: ctx.google.issue({ email }), inviteToken });
    expect(first.body).toMatchObject({ status: 'needs_profile', mode: 'invite' });

    const done = await complete({
      mode: 'invite',
      pendingToken: first.body.pendingToken,
      inviteToken,
      name: 'Fatima Ali',
      phone: '+971 50 123 4567',
      timezone: 'Asia/Dubai',
      consent: true,
    });
    expect(done.status).toBe(201);
    expect(done.body.projectId).toBe(projectId);
    expect(done.body.user).toMatchObject({
      accountType: 'invited',
      country: 'AE',
      timezone: 'Asia/Dubai',
    });

    const project = await authed(ctx, done.body.accessToken)
      .get(`${API}/projects/${projectId}`)
      .expect(200);
    expect(project.body.project.role).toBe('client_owner');
  });

  it('refuses a Google account whose email does not match the invite', async () => {
    const owner = await createAgency(ctx);
    const projectId = await createProject(ctx, owner);
    const email = uniqueEmail('invited');
    await authed(ctx, owner.token)
      .post(`${API}/projects/${projectId}/invites`)
      .send({ email, role: 'developer' })
      .expect(201);
    const inviteToken = tokenFrom(lastEmail(ctx, email, 'invite'));

    const res = await google({
      credential: ctx.google.issue({ email: uniqueEmail('someone-else') }),
      inviteToken,
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('INVITE_EMAIL_MISMATCH');
  });

  it('rejects bad tokens, unverified Google emails and forged pending tokens', async () => {
    const bad = await google({ credential: 'x'.repeat(40) });
    expect(bad.status).toBe(401);
    expect(bad.body.error.code).toBe('GOOGLE_TOKEN_INVALID');

    const unverified = await google({
      credential: ctx.google.issue({ email: uniqueEmail(), emailVerified: false }),
    });
    expect(unverified.body.error.code).toBe('GOOGLE_TOKEN_INVALID');

    const forged = await complete({
      mode: 'agency',
      pendingToken: 'y'.repeat(60),
      name: 'Eve',
      agencyName: 'Eve Inc',
      phone: '9876543210',
      consent: true,
    });
    expect(forged.status).toBe(401);
    expect(forged.body.error.code).toBe('SESSION_EXPIRED');
  });

  it('says so clearly when Google sign-in is not configured', async () => {
    const app = ctx.buildApp({}, null);
    const res = await request(app)
      .post(`${API}/auth/google`)
      .send({ credential: 'x'.repeat(40) });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('GOOGLE_NOT_CONFIGURED');
  });
});
