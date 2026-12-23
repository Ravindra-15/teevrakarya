import { randomUUID } from 'node:crypto';
import type { ProjectRole, SendEmailJob, UserDto } from '@teevrakarya/shared';
import type { Express } from 'express';
import mongoose from 'mongoose';
import request from 'supertest';
import { expect, inject } from 'vitest';
import { createApp } from '../src/app';
import { parseEnv, type Env } from '../src/config/env';
import { createLogger } from '../src/config/logger';
import { ensureIndexes } from '../src/db/connect';
import { MemoryQueue } from '../src/queue/memory';
import { createRecordingRealtime, type RecordedEvent } from '../src/realtime/types';
import type { GoogleProfile, GoogleVerifier } from '../src/services/google-verifier';
import type { AppDeps } from '../src/services/types';

export const PASSWORD = 'Str0ngPassword!';
export const API = '/api/v1';

/** Stands in for Google: tests mint "ID tokens" for any profile. */
export class FakeGoogleVerifier implements GoogleVerifier {
  private readonly tokens = new Map<string, GoogleProfile>();

  issue(profile: Partial<GoogleProfile> & { email: string }): string {
    const token = `fake-google-${randomUUID()}`;
    this.tokens.set(token, {
      sub: profile.sub ?? randomUUID(),
      email: profile.email,
      name: profile.name ?? 'Google User',
      emailVerified: profile.emailVerified ?? true,
    });
    return token;
  }

  verify(credential: string): Promise<GoogleProfile> {
    const profile = this.tokens.get(credential);
    return profile ? Promise.resolve(profile) : Promise.reject(new Error('Invalid Google token'));
  }
}

export function makeEnv(overrides: Record<string, string> = {}): Env {
  return parseEnv({
    NODE_ENV: 'test',
    MONGODB_URI: inject('mongoUri'),
    JWT_ACCESS_SECRET: 'test-only-secret-0123456789-0123456789',
    WEB_URL: 'http://localhost:5173',
    CORS_ORIGINS: 'http://localhost:5173',
    QUEUE_DRIVER: 'memory',
    GOOGLE_CLIENT_ID: 'test-client-id',
    RATE_LIMIT_GLOBAL: '100000',
    RATE_LIMIT_AUTH: '100000',
    RATE_LIMIT_REFRESH: '100000',
    RATE_LIMIT_EMAIL: '100000',
    RATE_LIMIT_WRITE: '100000',
    RATE_LIMIT_UPLOAD: '100000',
    AI_FEEDBACK_PER_HOUR: '1000',
    ...overrides,
  });
}

export interface TestContext {
  app: Express;
  queue: MemoryQueue;
  /** Live events the services published (Socket.io is tested separately). */
  realtime: RecordedEvent[];
  google: FakeGoogleVerifier;
  env: Env;
  buildApp(
    overrides?: Record<string, string>,
    googleVerifier?: GoogleVerifier | null,
    extra?: Partial<AppDeps>,
  ): Express;
  close(): Promise<void>;
}

/** Each test file gets its own fresh database on the shared replica set. */
export async function createTestContext(): Promise<TestContext> {
  const dbName = `tk_test_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  await mongoose.connect(inject('mongoUri'), { dbName });
  await ensureIndexes();
  const env = makeEnv();
  const queue = new MemoryQueue();
  const google = new FakeGoogleVerifier();
  const logger = createLogger(env);
  const recorder = createRecordingRealtime();
  return {
    app: createApp({ env, logger, queue, googleVerifier: google, realtime: recorder.realtime }),
    queue,
    realtime: recorder.events,
    google,
    env,
    buildApp(overrides = {}, googleVerifier = google, extra = {}) {
      const custom = makeEnv(overrides);
      return createApp({
        env: custom,
        logger,
        queue,
        googleVerifier,
        realtime: recorder.realtime,
        ...extra,
      });
    },
    async close() {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    },
  };
}

let counter = 0;
export function uniqueEmail(prefix = 'user'): string {
  counter += 1;
  return `${prefix}.${counter}.${randomUUID().slice(0, 8)}@example.com`;
}

export function authed(ctx: TestContext, token: string) {
  const header = `Bearer ${token}`;
  return {
    get: (url: string) => request(ctx.app).get(url).set('Authorization', header),
    post: (url: string) => request(ctx.app).post(url).set('Authorization', header),
    patch: (url: string) => request(ctx.app).patch(url).set('Authorization', header),
    delete: (url: string) => request(ctx.app).delete(url).set('Authorization', header),
  };
}

export function emailsTo(
  ctx: TestContext,
  to: string,
  template?: SendEmailJob['template'],
): SendEmailJob[] {
  return ctx.queue.jobs
    .filter((job) => job.name === 'email.send')
    .map((job) => job.payload as SendEmailJob)
    .filter((job) => job.to === to && (!template || job.template === template));
}

export function lastEmail(
  ctx: TestContext,
  to: string,
  template?: SendEmailJob['template'],
): SendEmailJob {
  const job = emailsTo(ctx, to, template).at(-1);
  if (!job) throw new Error(`No ${template ?? ''} email was queued for ${to}`);
  return job;
}

/** Pulls the secret token out of the link in an email, like a user clicking it. */
export function tokenFrom(job: SendEmailJob): string {
  if (!('url' in job.data)) throw new Error(`${job.template} emails have no link`);
  const url = new URL(job.data.url);
  const token = url.searchParams.get('token') ?? url.pathname.split('/').at(-1);
  if (!token) throw new Error('No token in link');
  return token;
}

export function refreshCookie(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie'];
  const cookies = Array.isArray(raw) ? (raw as string[]) : [];
  const cookie = cookies.find((value) => value.startsWith('tk_refresh='));
  if (!cookie) throw new Error('No refresh cookie was set');
  return cookie.split(';')[0] ?? '';
}

export interface Actor {
  token: string;
  user: UserDto;
  email: string;
  cookie: string;
}

export async function registerAgency(
  ctx: TestContext,
  overrides: Record<string, unknown> = {},
): Promise<Actor> {
  const email = typeof overrides.email === 'string' ? overrides.email : uniqueEmail('agency');
  const res = await request(ctx.app)
    .post(`${API}/auth/register`)
    .send({
      name: 'Asha Verma',
      email,
      agencyName: 'Verma Digital',
      phone: '9876543210',
      password: PASSWORD,
      consent: true,
      ...overrides,
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { token: res.body.accessToken, user: res.body.user, email, cookie: refreshCookie(res) };
}

export async function verifyEmail(ctx: TestContext, email: string): Promise<void> {
  const token = tokenFrom(lastEmail(ctx, email, 'verify_email'));
  await request(ctx.app).post(`${API}/auth/verify-email`).send({ token }).expect(200);
}

export interface Agency extends Actor {
  workspaceId: string;
}

/** A verified agency owner with their workspace. */
export async function createAgency(ctx: TestContext): Promise<Agency> {
  const actor = await registerAgency(ctx);
  await verifyEmail(ctx, actor.email);
  const res = await authed(ctx, actor.token).get(`${API}/workspaces`).expect(200);
  return { ...actor, workspaceId: res.body.workspaces[0].id };
}

export async function createProject(
  ctx: TestContext,
  owner: Agency,
  name = 'Acme Web',
): Promise<string> {
  const res = await authed(ctx, owner.token)
    .post(`${API}/workspaces/${owner.workspaceId}/projects`)
    .send({ name });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.project.id;
}

export async function inviteAndJoin(
  ctx: TestContext,
  inviter: { token: string },
  projectId: string,
  role: ProjectRole,
  options: { email?: string; phone?: string; timezone?: string } = {},
): Promise<Actor> {
  const email = options.email ?? uniqueEmail(role);
  const invite = await authed(ctx, inviter.token)
    .post(`${API}/projects/${projectId}/invites`)
    .send({ email, role });
  expect(invite.status, JSON.stringify(invite.body)).toBe(201);
  const token = tokenFrom(lastEmail(ctx, email, 'invite'));
  const res = await request(ctx.app)
    .post(`${API}/invites/${token}/register`)
    .send({
      name: `Test ${role.replace('_', ' ')}`,
      password: PASSWORD,
      timezone: options.timezone ?? 'Asia/Kolkata',
      consent: true,
      ...(options.phone ? { phone: options.phone } : {}),
    });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return { token: res.body.accessToken, user: res.body.user, email, cookie: refreshCookie(res) };
}

export type Team = Record<ProjectRole, Actor> & { owner: Agency; projectId: string };

/** A project with one person in every project role (the owner manages it via the workspace). */
export async function createTeam(ctx: TestContext): Promise<Team> {
  const owner = await createAgency(ctx);
  const projectId = await createProject(ctx, owner);
  const project_manager = await inviteAndJoin(ctx, owner, projectId, 'project_manager');
  const tech_lead = await inviteAndJoin(ctx, owner, projectId, 'tech_lead');
  const developer = await inviteAndJoin(ctx, owner, projectId, 'developer');
  const client_owner = await inviteAndJoin(ctx, owner, projectId, 'client_owner');
  const client_member = await inviteAndJoin(ctx, owner, projectId, 'client_member');
  return { owner, projectId, project_manager, tech_lead, developer, client_owner, client_member };
}
