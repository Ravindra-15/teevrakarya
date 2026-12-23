import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API, PASSWORD, createTestContext, registerAgency, type TestContext } from './helpers';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await createTestContext();
});
afterAll(async () => {
  await ctx.close();
});

describe('HTTP hardening', () => {
  it('sends security headers, a request id and no caching', async () => {
    const res = await request(ctx.app).get(`${API}/health`).expect(200);
    expect(res.body).toMatchObject({ status: 'ok', database: 'up' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBeDefined();
    expect(res.headers['strict-transport-security']).toBeDefined();
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('allows only listed origins (CORS allow-list)', async () => {
    const allowed = await request(ctx.app)
      .options(`${API}/auth/login`)
      .set('Origin', 'http://localhost:5173')
      .set('Access-Control-Request-Method', 'POST');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');

    const blocked = await request(ctx.app)
      .options(`${API}/auth/login`)
      .set('Origin', 'https://evil.example')
      .set('Access-Control-Request-Method', 'POST');
    expect(blocked.headers['access-control-allow-origin']).toBeUndefined();
  });

  it('rate-limits sign-in attempts', async () => {
    const app = ctx.buildApp({ RATE_LIMIT_AUTH: '3' });
    const { email } = await registerAgency(ctx);
    for (let i = 0; i < 3; i += 1) {
      await request(app).post(`${API}/auth/login`).send({ email, password: PASSWORD }).expect(200);
    }
    const limited = await request(app)
      .post(`${API}/auth/login`)
      .send({ email, password: PASSWORD });
    expect(limited.status).toBe(429);
    expect(limited.body.error.code).toBe('RATE_LIMITED');
  });

  it('never leaks internals in errors', async () => {
    const malformed = await request(ctx.app)
      .post(`${API}/auth/login`)
      .set('Content-Type', 'application/json')
      .send('{"email": ');
    expect(malformed.status).toBe(400);
    expect(malformed.body.error).toMatchObject({
      code: 'VALIDATION_ERROR',
      requestId: expect.any(String),
    });
    expect(JSON.stringify(malformed.body)).not.toMatch(/at \w+ \(|node_modules|stack/i);

    const missing = await request(ctx.app).get(`${API}/does-not-exist`);
    expect(missing.status).toBe(404);
    expect(missing.body.error.code).toBe('NOT_FOUND');
  });

  it('rejects oversized bodies', async () => {
    const res = await request(ctx.app)
      .post(`${API}/auth/login`)
      .send({ email: 'a@b.co', password: 'x'.repeat(200_000) });
    expect(res.status).toBe(413);
    expect(res.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('ignores unexpected fields and operator injection attempts', async () => {
    const res = await request(ctx.app)
      .post(`${API}/auth/login`)
      .send({ email: { $ne: null }, password: { $ne: null } });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
  });
});
