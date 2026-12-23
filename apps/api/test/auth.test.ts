import { CSRF_HEADER, CSRF_HEADER_VALUE, INDIA_ONLY_MESSAGE } from '@teevrakarya/shared';
import { SignJWT } from 'jose';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SecurityEvent } from '../src/models/events.model';
import { User } from '../src/models/user.model';
import {
  API,
  PASSWORD,
  authed,
  createAgency,
  createTestContext,
  emailsTo,
  lastEmail,
  refreshCookie,
  registerAgency,
  tokenFrom,
  uniqueEmail,
  verifyEmail,
  type TestContext,
} from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => {
  await ctx.close();
});

const login = (email: string, password: string) =>
  request(ctx.app).post(`${API}/auth/login`).send({ email, password });

const refresh = (cookie: string) =>
  request(ctx.app)
    .post(`${API}/auth/refresh`)
    .set('Cookie', cookie)
    .set(CSRF_HEADER, CSRF_HEADER_VALUE);

describe('agency sign-up (India rules)', () => {
  it('creates the user, their workspace and a session', async () => {
    const email = uniqueEmail('asha');
    const res = await request(ctx.app).post(`${API}/auth/register`).send({
      name: 'Asha Verma',
      email: email.toUpperCase(),
      agencyName: 'Asha Studio',
      phone: '+91 98765 43210',
      password: PASSWORD,
      consent: true,
    });

    expect(res.status).toBe(201);
    expect(res.body.accessToken).toEqual(expect.any(String));
    expect(res.body.user).toMatchObject({
      email,
      phone: '+919876543210',
      country: 'IN',
      timezone: 'Asia/Kolkata',
      accountType: 'agency',
      emailVerified: false,
      hasPassword: true,
    });
    expect(res.body.user).not.toHaveProperty('passwordHash');

    const cookie = String(res.headers['set-cookie']);
    expect(cookie).toContain('tk_refresh=');
    expect(cookie).toContain('HttpOnly');
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Path=/api/v1/auth');

    const workspaces = await authed(ctx, res.body.accessToken).get(`${API}/workspaces`).expect(200);
    expect(workspaces.body.workspaces).toEqual([
      expect.objectContaining({ name: 'Asha Studio', role: 'owner' }),
    ]);

    expect(lastEmail(ctx, email, 'verify_email').data).toMatchObject({
      url: expect.stringMatching(/^http:\/\/localhost:5173\/verify-email\?token=[\w-]{43}$/),
    });
    const stored = await User.findOne({ email });
    expect(stored?.passwordHash).toMatch(/^\$argon2id\$/);
    expect(stored?.consentAt).toBeInstanceOf(Date);
  });

  it('shows the polite India-only message for a foreign mobile number', async () => {
    const res = await request(ctx.app).post(`${API}/auth/register`).send({
      name: 'John',
      email: uniqueEmail(),
      agencyName: 'Dubai Devs',
      phone: '+971 50 123 4567',
      password: PASSWORD,
      consent: true,
    });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.fieldErrors.phone).toBe(INDIA_ONLY_MESSAGE);
  });

  it.each([
    ['without consent', { consent: false }, 'consent'],
    ['with a weak password', { password: 'password123' }, 'password'],
    ['with an invalid email', { email: 'not-an-email' }, 'email'],
    ['with a mistyped mobile', { phone: '12345' }, 'phone'],
  ])('rejects sign-up %s', async (_label, overrides, field) => {
    const res = await request(ctx.app)
      .post(`${API}/auth/register`)
      .send({
        name: 'Asha',
        email: uniqueEmail(),
        agencyName: 'Asha Studio',
        phone: '9876543210',
        password: PASSWORD,
        consent: true,
        ...overrides,
      });
    expect(res.status).toBe(400);
    expect(res.body.error.fieldErrors).toHaveProperty(field);
  });

  it('refuses a second account with the same email', async () => {
    const { email } = await registerAgency(ctx);
    const res = await request(ctx.app).post(`${API}/auth/register`).send({
      name: 'Asha',
      email,
      agencyName: 'Another',
      phone: '9876543210',
      password: PASSWORD,
      consent: true,
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('EMAIL_TAKEN');
  });
});

describe('sign-in and lockout', () => {
  it('signs in, and gives the same generic error for a wrong password or unknown email', async () => {
    const { email } = await registerAgency(ctx);
    await login(email, PASSWORD).expect(200);

    const wrong = await login(email, 'Wr0ngPassword!');
    const unknown = await login(uniqueEmail('ghost'), 'Wr0ngPassword!');
    for (const res of [wrong, unknown]) {
      expect(res.status).toBe(401);
      expect(res.body.error).toMatchObject({
        code: 'INVALID_CREDENTIALS',
        message: 'Email or password is incorrect.',
      });
    }
  });

  it('locks the account after 5 failures, even for the right password', async () => {
    const { email, user } = await registerAgency(ctx);
    for (let i = 0; i < 5; i += 1) await login(email, 'Wr0ngPassword!').expect(401);

    const locked = await login(email, PASSWORD);
    expect(locked.status).toBe(429);
    expect(locked.body.error.code).toBe('ACCOUNT_LOCKED');
    expect(locked.body.error.retryAfterSeconds).toBeGreaterThan(0);
    expect(locked.headers['retry-after']).toBeDefined();
    expect(await SecurityEvent.exists({ type: 'login.locked', userId: user.id })).toBeTruthy();
  });
});

describe('sessions and refresh tokens', () => {
  it('rotates the refresh token and treats reuse of an old one as theft', async () => {
    const agency = await registerAgency(ctx);

    const first = await refresh(agency.cookie).expect(200);
    const rotated = refreshCookie(first);
    expect(rotated).not.toBe(agency.cookie);
    await authed(ctx, first.body.accessToken).get(`${API}/me`).expect(200);

    // Someone replays the old token: the whole session is revoked.
    const replay = await refresh(agency.cookie);
    expect(replay.status).toBe(401);
    expect(replay.body.error.code).toBe('SESSION_EXPIRED');
    expect(
      await SecurityEvent.exists({ type: 'refresh.reuse_detected', userId: agency.user.id }),
    ).toBeTruthy();

    // ...so even the newest token and the current access token stop working.
    await refresh(rotated).expect(401);
    await authed(ctx, first.body.accessToken).get(`${API}/me`).expect(401);
  });

  it('requires the CSRF header on refresh', async () => {
    const agency = await registerAgency(ctx);
    const res = await request(ctx.app).post(`${API}/auth/refresh`).set('Cookie', agency.cookie);
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('CSRF_FAILED');
  });

  it('logout revokes the session on the server', async () => {
    const agency = await registerAgency(ctx);
    await request(ctx.app)
      .post(`${API}/auth/logout`)
      .set('Cookie', agency.cookie)
      .set(CSRF_HEADER, CSRF_HEADER_VALUE)
      .expect(204);
    await refresh(agency.cookie).expect(401);
    await authed(ctx, agency.token).get(`${API}/me`).expect(401);
  });

  it('"sign out everywhere" ends every session', async () => {
    const agency = await registerAgency(ctx);
    const second = await login(agency.email, PASSWORD).expect(200);
    await authed(ctx, agency.token).post(`${API}/me/logout-all`).expect(204);
    await authed(ctx, agency.token).get(`${API}/me`).expect(401);
    await authed(ctx, second.body.accessToken).get(`${API}/me`).expect(401);
  });

  it('rejects missing, forged and expired access tokens', async () => {
    const noHeader = await request(ctx.app).get(`${API}/me`);
    expect(noHeader.status).toBe(401);
    expect(noHeader.body.error.code).toBe('UNAUTHENTICATED');

    await authed(ctx, 'not-a-jwt').get(`${API}/me`).expect(401);

    const forged = await new SignJWT({ sid: '0'.repeat(24) })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('0'.repeat(24))
      .setIssuer('teevrakarya-api')
      .setAudience('teevrakarya-web')
      .setExpirationTime('15m')
      .sign(new TextEncoder().encode('some-other-secret-that-is-long-enough-123'));
    await authed(ctx, forged).get(`${API}/me`).expect(401);

    const expired = await new SignJWT({ sid: '0'.repeat(24) })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject('0'.repeat(24))
      .setIssuer('teevrakarya-api')
      .setAudience('teevrakarya-web')
      .setExpirationTime(Math.floor(Date.now() / 1000) - 60)
      .sign(new TextEncoder().encode(ctx.env.JWT_ACCESS_SECRET));
    const res = await authed(ctx, expired).get(`${API}/me`);
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('TOKEN_EXPIRED');
  });
});

describe('email verification', () => {
  it('verifies with a single-use link', async () => {
    const agency = await registerAgency(ctx);
    const token = tokenFrom(lastEmail(ctx, agency.email, 'verify_email'));
    await request(ctx.app).post(`${API}/auth/verify-email`).send({ token }).expect(200);

    const me = await authed(ctx, agency.token).get(`${API}/me`).expect(200);
    expect(me.body.user.emailVerified).toBe(true);

    const again = await request(ctx.app).post(`${API}/auth/verify-email`).send({ token });
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe('LINK_INVALID');
  });

  it('blocks project creation until the email is verified', async () => {
    const agency = await registerAgency(ctx);
    const workspaces = await authed(ctx, agency.token).get(`${API}/workspaces`);
    const workspaceId = workspaces.body.workspaces[0].id as string;

    const blocked = await authed(ctx, agency.token)
      .post(`${API}/workspaces/${workspaceId}/projects`)
      .send({ name: 'Acme' });
    expect(blocked.status).toBe(403);
    expect(blocked.body.error.code).toBe('EMAIL_NOT_VERIFIED');

    await verifyEmail(ctx, agency.email);
    await authed(ctx, agency.token)
      .post(`${API}/workspaces/${workspaceId}/projects`)
      .send({ name: 'Acme' })
      .expect(201);
  });

  it('resends verification only while unverified, and old links stop working', async () => {
    const agency = await registerAgency(ctx);
    const oldToken = tokenFrom(lastEmail(ctx, agency.email, 'verify_email'));
    await authed(ctx, agency.token).post(`${API}/auth/resend-verification`).expect(200);
    expect(emailsTo(ctx, agency.email, 'verify_email')).toHaveLength(2);
    await request(ctx.app).post(`${API}/auth/verify-email`).send({ token: oldToken }).expect(400);
    await verifyEmail(ctx, agency.email);
  });
});

describe('passwords', () => {
  it('resets the password, signs out everywhere and never reveals which emails exist', async () => {
    const agency = await createAgency(ctx);
    const unknown = await request(ctx.app)
      .post(`${API}/auth/forgot-password`)
      .send({ email: uniqueEmail('ghost') });
    const known = await request(ctx.app)
      .post(`${API}/auth/forgot-password`)
      .send({ email: agency.email });
    expect(unknown.status).toBe(200);
    expect(known.status).toBe(200);
    expect(unknown.body).toEqual(known.body);

    const token = tokenFrom(lastEmail(ctx, agency.email, 'reset_password'));
    await request(ctx.app)
      .post(`${API}/auth/reset-password`)
      .send({ token, password: 'weak' })
      .expect(400);
    await request(ctx.app)
      .post(`${API}/auth/reset-password`)
      .send({ token, password: 'N3wPassword!!' })
      .expect(200);

    await authed(ctx, agency.token).get(`${API}/me`).expect(401);
    await login(agency.email, PASSWORD).expect(401);
    await login(agency.email, 'N3wPassword!!').expect(200);
    const reuse = await request(ctx.app)
      .post(`${API}/auth/reset-password`)
      .send({ token, password: 'An0therPassword' });
    expect(reuse.body.error.code).toBe('LINK_INVALID');
    expect(emailsTo(ctx, agency.email, 'password_changed')).toHaveLength(1);
  });

  it('changes the password and keeps only the current device signed in', async () => {
    const agency = await registerAgency(ctx);
    const other = await login(agency.email, PASSWORD).expect(200);

    const wrong = await authed(ctx, agency.token)
      .post(`${API}/me/change-password`)
      .send({ currentPassword: 'Wr0ngPassword!', newPassword: 'N3wPassword!!' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error.fieldErrors.currentPassword).toBeDefined();

    await authed(ctx, agency.token)
      .post(`${API}/me/change-password`)
      .send({ currentPassword: PASSWORD, newPassword: 'N3wPassword!!' })
      .expect(200);
    await authed(ctx, agency.token).get(`${API}/me`).expect(200);
    await authed(ctx, other.body.accessToken).get(`${API}/me`).expect(401);
  });
});

describe('profile', () => {
  it('keeps agency phones Indian', async () => {
    const agency = await registerAgency(ctx);
    const foreign = await authed(ctx, agency.token)
      .patch(`${API}/me`)
      .send({ phone: '+971501234567' });
    expect(foreign.status).toBe(400);
    expect(foreign.body.error.code).toBe('INDIA_ONLY');

    const ok = await authed(ctx, agency.token)
      .patch(`${API}/me`)
      .send({ name: 'Asha V', phone: '8123456789', timezone: 'Asia/Calcutta' })
      .expect(200);
    expect(ok.body.user).toMatchObject({
      name: 'Asha V',
      phone: '+918123456789',
      timezone: 'Asia/Kolkata',
    });
  });
});
