import type {
  AvailableRepoDto,
  GithubSetupDto,
  RepositoryDto,
  RequestCodeDto,
  RequestDto,
} from '@teevrakarya/shared';
import type { Express } from 'express';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createFakeGitHub } from '../src/github/fake';
import { createCodeProcessor } from '../src/github/processor';
import { signWebhookBody } from '../src/github/signature';
import { AuditEvent, SecurityEvent } from '../src/models/events.model';
import { CodeLink, PullRequest, Repository, WebhookDelivery } from '../src/models/github.model';
import { createRecordingRealtime } from '../src/realtime/types';
import { createNotificationService } from '../src/services/notifications';
import {
  API,
  authed,
  createTeam,
  createTestContext,
  type Actor,
  type Team,
  type TestContext,
} from './helpers';

const silent = pino({ level: 'silent' });
const SECRET = 'test-webhook-secret-0123456789';
const GITHUB_ENV = {
  GITHUB_APP_ID: '12345',
  GITHUB_APP_SLUG: 'teevrakarya-test',
  GITHUB_APP_PRIVATE_KEY: '-----BEGIN RSA PRIVATE KEY-----\\nfake\\n-----END RSA PRIVATE KEY-----',
  GITHUB_APP_CLIENT_ID: 'Iv1.test',
  GITHUB_APP_CLIENT_SECRET: 'client-secret',
  GITHUB_WEBHOOK_SECRET: SECRET,
};
const INSTALLATION = 101;
const WEB = {
  id: 9001,
  fullName: 'verma-digital/shopkart-web',
  private: true,
  defaultBranch: 'main',
};
const APIREPO = {
  id: 9002,
  fullName: 'verma-digital/shopkart-api',
  private: true,
  defaultBranch: 'main',
};
const sha = (n: number) => n.toString(16).padStart(40, '0');

let ctx: TestContext;
let app: Express;
let team: Team;
let other: Team;
const fake = createFakeGitHub({ webUrl: 'http://localhost:5173' });
const recorder = createRecordingRealtime();
let processor: ReturnType<typeof createCodeProcessor>;
const keys = { coupon: '', whatsapp: '', twoRepos: '', search: '', internal: '', waiting: '' };
let webRepoId = '';
let apiRepoId = '';

type Who = Actor | Team['owner'];
const as = (who: Who) => {
  const header = `Bearer ${who.token}`;
  return {
    get: (url: string) => request(app).get(url).set('Authorization', header),
    post: (url: string) => request(app).post(url).set('Authorization', header),
    put: (url: string) => request(app).put(url).set('Authorization', header),
    patch: (url: string) => request(app).patch(url).set('Authorization', header),
    delete: (url: string) => request(app).delete(url).set('Authorization', header),
  };
};
const projectUrl = (t: Team = team) => `${API}/projects/${t.projectId}`;

let deliveries = 0;
function deliver(
  event: string,
  payload: unknown,
  options: { secret?: string | null; deliveryId?: string; contentType?: string } = {},
) {
  const body = JSON.stringify(payload);
  const req = request(app)
    .post(`${API}/webhooks/github`)
    .set('Content-Type', options.contentType ?? 'application/json')
    .set('X-GitHub-Event', event)
    .set('X-GitHub-Delivery', options.deliveryId ?? `delivery-${(deliveries += 1)}`);
  if (options.secret !== null)
    req.set('X-Hub-Signature-256', signWebhookBody(options.secret ?? SECRET, body));
  return req.send(body);
}

const repoPayload = (repo: typeof WEB) => ({
  id: repo.id,
  full_name: repo.fullName,
  private: repo.private,
  default_branch: repo.defaultBranch,
});

function push(
  repo: typeof WEB,
  branch: string,
  commits: { id: string; message: string }[],
  extra: Record<string, unknown> = {},
) {
  return {
    ref: `refs/heads/${branch}`,
    before: sha(1),
    after: commits.at(-1)?.id ?? sha(2),
    forced: false,
    deleted: false,
    repository: repoPayload(repo),
    installation: { id: INSTALLATION },
    commits: commits.map((commit) => ({
      ...commit,
      timestamp: '2026-12-23T10:00:00Z',
      author: { name: 'Neha Gupta', username: 'neha-dev', email: 'neha@private.example' },
      added: ['src/checkout.ts'],
      modified: [],
      removed: [],
    })),
    ...extra,
  };
}

function pullRequest(
  repo: typeof WEB,
  action: string,
  pr: {
    number: number;
    title: string;
    state?: 'open' | 'closed';
    merged?: boolean;
    base?: string;
    head?: string;
    draft?: boolean;
    updatedAt?: string;
  },
) {
  return {
    action,
    pull_request: {
      number: pr.number,
      title: pr.title,
      body: '',
      state: pr.state ?? 'open',
      draft: pr.draft ?? false,
      merged: pr.merged ?? false,
      merged_at: pr.merged ? '2026-12-23T12:00:00Z' : null,
      closed_at: pr.state === 'closed' ? '2026-12-23T12:00:00Z' : null,
      updated_at: pr.updatedAt ?? '2026-12-23T12:00:00Z',
      base: { ref: pr.base ?? 'main' },
      head: { ref: pr.head ?? `feature/${pr.number}` },
      user: { login: 'neha-dev' },
    },
    repository: repoPayload(repo),
    installation: { id: INSTALLATION },
  };
}

async function requestByKey(key: string, who: Who = team.project_manager): Promise<RequestDto> {
  const res = await authed(ctx, who.token).get(`${projectUrl()}/requests/${key}`).expect(200);
  return res.body.request as RequestDto;
}

async function codeOf(key: string, who: Who = team.project_manager) {
  const res = await as(who).get(`${projectUrl()}/requests/${key}/code`);
  return res;
}

async function createRequest(who: Who, body: Record<string, unknown>) {
  const res = await authed(ctx, who.token)
    .post(`${projectUrl()}/requests`)
    .send({ type: 'feature', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.request as RequestDto;
}

async function approve(key: string) {
  const current = await requestByKey(key);
  await authed(ctx, team.project_manager.token)
    .post(`${projectUrl()}/requests/${key}/move`)
    .send({ version: current.version, status: 'approved' })
    .expect(200);
}

async function linkInstallation(who: Who, t: Team) {
  const start = await as(who)
    .post(`${projectUrl(t)}/github/install`)
    .expect(200);
  const url = new URL(start.body.url as string);
  return as(who)
    .post(`${API}/github/callback`)
    .send({
      code: url.searchParams.get('code'),
      installationId: Number(url.searchParams.get('installation_id')),
      state: url.searchParams.get('state'),
    });
}

beforeAll(async () => {
  ctx = await createTestContext();
  app = ctx.buildApp(GITHUB_ENV, undefined, { github: fake.gateway });
  fake.addInstallation(
    {
      id: INSTALLATION,
      accountLogin: 'verma-digital',
      accountId: 77,
      accountType: 'Organization',
      suspended: false,
    },
    [WEB, APIREPO],
  );
  const notifications = createNotificationService({
    env: ctx.env,
    queue: ctx.queue,
    logger: silent,
    realtime: recorder.realtime,
  });
  processor = createCodeProcessor({
    gateway: fake.gateway,
    realtime: recorder.realtime,
    logger: silent,
    notifications,
    webUrl: 'https://github.com',
  });
  ctx.queue.process('github.webhook', (payload, meta) =>
    processor.processDelivery(payload.deliveryId, meta),
  );
  ctx.queue.process('github.import', (payload, meta) =>
    processor.importRepository(payload.repositoryId, meta),
  );
  ctx.queue.process('github.catch_up', (payload, meta) =>
    processor.catchUpRepository(payload.repositoryId, meta),
  );
  await ctx.queue.start();

  team = await createTeam(ctx);
  other = await createTeam(ctx);
  // TK-1..TK-4 approved, TK-5 internal (approved on creation), TK-6 still waiting for approval.
  for (const [name, title] of [
    ['coupon', 'Coupon total is wrong at checkout'],
    ['whatsapp', 'Add a WhatsApp chat button'],
    ['twoRepos', 'Show order tracking on web and API'],
    ['search', 'Speed up search results'],
  ] as const) {
    const created = await createRequest(team.client_owner, { title });
    keys[name] = created.key;
    await approve(created.key);
  }
  keys.internal = (
    await createRequest(team.tech_lead, { title: 'Upgrade payment SDK', internal: true })
  ).key;
  keys.waiting = (await createRequest(team.client_member, { title: 'Logo is too small' })).key;
  // History on GitHub before connecting: imported, linked, but cards stay where they are.
  fake.addCommit(WEB.fullName, 'main', {
    sha: sha(100),
    message: `${keys.coupon}: first coupon fix`,
    authorName: 'Neha Gupta',
    authorLogin: 'neha-dev',
    committedAt: '2026-12-20T10:00:00Z',
  });
  fake.setPull(WEB.fullName, {
    number: 3,
    title: `${keys.search} faster search`,
    body: '',
    state: 'merged',
    draft: false,
    baseBranch: 'main',
    headBranch: 'feature/search',
    authorLogin: 'neha-dev',
    mergedAt: '2026-12-21T10:00:00Z',
    closedAt: '2026-12-21T10:00:00Z',
    updatedAt: '2026-12-21T10:00:00Z',
  });
}, 90_000);

afterAll(async () => {
  await ctx.close();
});

describe('connecting GitHub (row: connect repositories and webhooks)', () => {
  it('shows the setup to the team, not to clients', async () => {
    const pm = await as(team.project_manager).get(`${projectUrl()}/github`).expect(200);
    expect(pm.body as GithubSetupDto).toEqual({
      configured: true,
      installations: [],
      canConnect: true,
    });
    const dev = await as(team.developer).get(`${projectUrl()}/github`).expect(200);
    expect((dev.body as GithubSetupDto).canConnect).toBe(false);
    await as(team.client_owner).get(`${projectUrl()}/github`).expect(403);
  });

  it('says so when this server has no GitHub App', async () => {
    const res = await authed(ctx, team.project_manager.token)
      .get(`${projectUrl()}/github`)
      .expect(200);
    expect((res.body as GithubSetupDto).configured).toBe(false);
    const install = await authed(ctx, team.project_manager.token).post(
      `${projectUrl()}/github/install`,
    );
    expect(install.body.error.code).toBe('GITHUB_NOT_CONFIGURED');
  });

  it('only project managers and tech leads start the install', async () => {
    await as(team.developer).post(`${projectUrl()}/github/install`).expect(403);
    await as(team.client_owner).post(`${projectUrl()}/github/install`).expect(403);
  });

  it('rejects unknown, reused or someone else’s install links', async () => {
    const bad = await as(team.project_manager)
      .post(`${API}/github/callback`)
      .send({ code: 'fake-github-code', installationId: INSTALLATION, state: 'x'.repeat(43) });
    expect(bad.body.error.code).toBe('LINK_INVALID');

    const start = await as(team.project_manager).post(`${projectUrl()}/github/install`).expect(200);
    const url = new URL(start.body.url as string);
    const body = {
      code: url.searchParams.get('code'),
      installationId: INSTALLATION,
      state: url.searchParams.get('state'),
    };
    await as(team.tech_lead).post(`${API}/github/callback`).send(body).expect(403);
    expect(await SecurityEvent.exists({ type: 'github.state_mismatch' })).toBeTruthy();
    // The state was spent by that attempt.
    const reused = await as(team.project_manager).post(`${API}/github/callback`).send(body);
    expect(reused.body.error.code).toBe('LINK_INVALID');
  });

  it('refuses an installation the person cannot manage on GitHub (forged installation id)', async () => {
    fake.setUserInstallations([555]);
    const res = await linkInstallation(team.project_manager, team);
    expect(res.status).toBe(403);
    expect(await SecurityEvent.exists({ type: 'github.installation_mismatch' })).toBeTruthy();
    fake.setUserInstallations([INSTALLATION]);
  });

  it('links the installation after GitHub confirms access', async () => {
    const res = await linkInstallation(team.tech_lead, team);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    expect(res.body).toEqual({ projectId: team.projectId });
    const setup = (await as(team.project_manager).get(`${projectUrl()}/github`).expect(200))
      .body as GithubSetupDto;
    expect(setup.installations).toEqual([
      expect.objectContaining({
        installationId: INSTALLATION,
        account: 'verma-digital',
        accountType: 'Organization',
      }),
    ]);
  });
});

describe('connecting repositories', () => {
  it('lists what the installation can see', async () => {
    const res = await as(team.project_manager)
      .get(`${projectUrl()}/github/repositories`)
      .expect(200);
    const repos = res.body.repositories as AvailableRepoDto[];
    expect(repos.map((repo) => repo.fullName)).toEqual([APIREPO.fullName, WEB.fullName]);
    expect(repos.every((repo) => repo.connectedTo === null)).toBe(true);
    await as(team.developer).get(`${projectUrl()}/github/repositories`).expect(403);
  });

  it('connects a repository and imports recent history without moving cards', async () => {
    const res = await as(team.tech_lead)
      .post(`${projectUrl()}/repositories`)
      .send({
        installationId: INSTALLATION,
        githubRepoId: WEB.id,
        label: 'Web app',
        techTags: ['React'],
      });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const repo = res.body.repository as RepositoryDto;
    webRepoId = repo.id;
    expect(repo).toMatchObject({ label: 'Web app', doneBranch: 'main', importStatus: 'pending' });
    await ctx.queue.drain();

    const list = (await as(team.developer).get(`${projectUrl()}/repositories`).expect(200)).body
      .repositories as RepositoryDto[];
    expect(list[0]).toMatchObject({
      importStatus: 'done',
      importSummary: { commits: 1, pullRequests: 1, linked: 2 },
    });
    expect((await requestByKey(keys.coupon)).status).toBe('approved');
    expect((await requestByKey(keys.search)).status).toBe('approved');
    expect((await requestByKey(keys.coupon)).code).toEqual({
      commits: 1,
      pullRequests: 0,
      progress: 'working',
    });
  });

  it('connects a second repository; each one belongs to a single project', async () => {
    const res = await as(team.project_manager)
      .post(`${projectUrl()}/repositories`)
      .send({ installationId: INSTALLATION, githubRepoId: APIREPO.id, label: 'API' })
      .expect(201);
    apiRepoId = (res.body.repository as RepositoryDto).id;
    await ctx.queue.drain();

    const again = await as(team.project_manager)
      .post(`${projectUrl()}/repositories`)
      .send({ installationId: INSTALLATION, githubRepoId: WEB.id });
    expect(again.body.error.code).toBe('REPO_ALREADY_CONNECTED');

    expect((await linkInstallation(other.project_manager, other)).status).toBe(200);
    const elsewhere = await as(other.project_manager)
      .post(`${projectUrl(other)}/repositories`)
      .send({ installationId: INSTALLATION, githubRepoId: WEB.id });
    expect(elsewhere.status).toBe(409);
    const missing = await as(team.project_manager)
      .post(`${projectUrl()}/repositories`)
      .send({ installationId: INSTALLATION, githubRepoId: 424242 });
    expect(missing.status).toBe(404);
  });

  it('only leads manage repositories; clients never see them', async () => {
    await as(team.developer)
      .post(`${projectUrl()}/repositories`)
      .send({ installationId: INSTALLATION, githubRepoId: APIREPO.id })
      .expect(403);
    await as(team.client_owner).get(`${projectUrl()}/repositories`).expect(403);
    await as(team.developer)
      .patch(`${projectUrl()}/repositories/${webRepoId}`)
      .send({ label: 'X' })
      .expect(403);
    const updated = await as(team.tech_lead)
      .patch(`${projectUrl()}/repositories/${webRepoId}`)
      .send({ techTags: ['React', 'Vite'], doneBranch: 'main' })
      .expect(200);
    expect((updated.body.repository as RepositoryDto).techTags).toEqual(['React', 'Vite']);
    await as(team.tech_lead)
      .patch(`${projectUrl()}/repositories/${webRepoId}`)
      .send({ doneBranch: '../x' })
      .expect(400);
  });
});

describe('the webhook endpoint', () => {
  it('rejects missing or wrong signatures, and logs them', async () => {
    const payload = push(WEB, 'main', []);
    expect((await deliver('push', payload, { secret: null })).status).toBe(401);
    expect((await deliver('push', payload, { secret: 'not-the-secret-0123456789' })).status).toBe(
      401,
    );
    expect(await SecurityEvent.countDocuments({ type: 'github.webhook_signature_invalid' })).toBe(
      2,
    );
    expect(await WebhookDelivery.countDocuments()).toBe(0);
  });

  it('wants JSON, and is off on servers without GitHub', async () => {
    const res = await deliver('push', push(WEB, 'main', []), {
      contentType: 'application/x-www-form-urlencoded',
    });
    expect(res.status).toBe(415);
    const off = await request(ctx.app)
      .post(`${API}/webhooks/github`)
      .set('Content-Type', 'application/json')
      .send('{}');
    expect(off.status).toBe(404);
  });

  it('stores each delivery once and answers fast', async () => {
    const payload = push(WEB, 'feature/whatsapp', [{ id: sha(201), message: 'wip' }]);
    const first = await deliver('push', payload, { deliveryId: 'same-delivery' });
    expect(first.status).toBe(202);
    const second = await deliver('push', payload, { deliveryId: 'same-delivery' });
    expect(second.status).toBe(200);
    expect(second.body).toEqual({ ok: true, duplicate: true });
    await ctx.queue.drain();
    const stored = await WebhookDelivery.findOne({ deliveryId: 'same-delivery' });
    expect(stored).toMatchObject({ status: 'processed', payload: null });
  });

  it('acknowledges ping and unknown events without processing them', async () => {
    expect((await deliver('ping', { zen: 'Keep it simple.' })).status).toBe(202);
    expect((await deliver('star', { action: 'created' })).status).toBe(202);
    expect(await WebhookDelivery.countDocuments({ status: 'ignored' })).toBe(2);
  });
});

describe('linking and moving work from GitHub', () => {
  it('links a commit that mentions the request and starts the work', async () => {
    await deliver(
      'push',
      push(WEB, 'feature/whatsapp', [
        { id: sha(202), message: `${keys.whatsapp}: floating chat button` },
      ]),
    ).expect(202);
    await ctx.queue.drain();
    const req = await requestByKey(keys.whatsapp);
    expect(req.status).toBe('in_progress');
    expect(req.code).toEqual({ commits: 1, pullRequests: 0, progress: 'working' });
    const moved = await AuditEvent.findOne({ action: 'request.moved', targetLabel: keys.whatsapp });
    expect(moved).toMatchObject({
      via: 'webhook',
      actorId: null,
      after: { status: 'in_progress', reason: 'commit_linked' },
    });
    // Author emails from the payload are never kept.
    expect(JSON.stringify(await CodeLink.find())).not.toContain('private.example');
  });

  it('keeps internal tasks to the team room and ignores other installations and prefixes', async () => {
    recorder.events.length = 0;
    await deliver(
      'push',
      push(WEB, 'main', [{ id: sha(203), message: `${keys.internal} bump SDK, also XYZ-1` }]),
    ).expect(202);
    await deliver('push', {
      ...push(WEB, 'main', [{ id: sha(204), message: `${keys.coupon} from a stranger` }]),
      installation: { id: 999 },
    }).expect(202);
    await ctx.queue.drain();
    const internalEvents = recorder.events.filter(
      (event) =>
        event.event === 'request.changed' &&
        (event.payload as { key: string }).key === keys.internal,
    );
    expect(internalEvents.length).toBeGreaterThan(0);
    expect(internalEvents.every((event) => event.audience === 'team')).toBe(true);
    expect(await CodeLink.exists({ ref: sha(204) })).toBeNull();
  });

  it('moves the request to In review when a pull request opens', async () => {
    await deliver(
      'pull_request',
      pullRequest(WEB, 'opened', { number: 11, title: `Chat button (${keys.whatsapp})` }),
    ).expect(202);
    await ctx.queue.drain();
    expect((await requestByKey(keys.whatsapp)).status).toBe('in_review');
  });

  it('moves it to Done when the pull request merges into the done branch, and tells the client', async () => {
    await deliver(
      'pull_request',
      pullRequest(WEB, 'closed', {
        number: 11,
        title: `Chat button (${keys.whatsapp})`,
        state: 'closed',
        merged: true,
      }),
    ).expect(202);
    await ctx.queue.drain();
    const req = await requestByKey(keys.whatsapp);
    expect(req.status).toBe('done');
    expect(req.code.progress).toBe('merged');
    const notes = await authed(ctx, team.client_owner.token)
      .get(`${API}/notifications`)
      .expect(200);
    const done = (
      notes.body.notifications as {
        type: string;
        requestKey: string;
        actor: unknown;
        body: string;
      }[]
    ).find((n) => n.type === 'request.done' && n.requestKey === keys.whatsapp);
    expect(done).toMatchObject({ actor: null });
    expect(done?.body).toContain('was merged');
  });

  it('waits for every repository the work needs', async () => {
    await deliver(
      'push',
      push(WEB, 'feature/tracking', [{ id: sha(301), message: `${keys.twoRepos} web part` }]),
    ).expect(202);
    await deliver(
      'push',
      push(APIREPO, 'feature/tracking', [{ id: sha(302), message: `${keys.twoRepos} api part` }]),
    ).expect(202);
    await deliver(
      'pull_request',
      pullRequest(WEB, 'closed', {
        number: 12,
        title: `${keys.twoRepos} web`,
        state: 'closed',
        merged: true,
      }),
    ).expect(202);
    await ctx.queue.drain();
    const req = await requestByKey(keys.twoRepos);
    expect(req.status).toBe('in_review');
    const code = (await codeOf(keys.twoRepos)).body as RequestCodeDto;
    expect(code.progress.map((repo) => [repo.label, repo.progress])).toEqual([
      ['API', 'working'],
      ['Web app', 'merged'],
    ]);
  });

  it('a lead can mark a repository not needed, which finishes the work', async () => {
    await as(team.developer)
      .put(`${projectUrl()}/requests/${keys.twoRepos}/repositories/${apiRepoId}`)
      .send({ needed: false })
      .expect(403);
    const res = await as(team.tech_lead)
      .put(`${projectUrl()}/requests/${keys.twoRepos}/repositories/${apiRepoId}`)
      .send({ needed: false })
      .expect(200);
    expect(
      (res.body as RequestCodeDto).progress.find((repo) => repo.label === 'API'),
    ).toMatchObject({
      progress: 'not_needed',
      needed: 'no',
    });
    const req = await requestByKey(keys.twoRepos);
    expect(req.status).toBe('done');
    const moved = await AuditEvent.findOne({
      action: 'request.moved',
      targetLabel: keys.twoRepos,
      'after.status': 'done',
    });
    expect(moved?.actorId?.toString()).toBe(team.tech_lead.user.id);
  });

  it('a pull request closed without merging, or merged elsewhere, leaves the card in review', async () => {
    await deliver(
      'pull_request',
      pullRequest(WEB, 'opened', { number: 13, title: `${keys.coupon} coupon fix` }),
    ).expect(202);
    await deliver(
      'pull_request',
      pullRequest(WEB, 'closed', {
        number: 13,
        title: `${keys.coupon} coupon fix`,
        state: 'closed',
      }),
    ).expect(202);
    await deliver(
      'pull_request',
      pullRequest(WEB, 'closed', {
        number: 14,
        title: `${keys.coupon} into develop`,
        state: 'closed',
        merged: true,
        base: 'develop',
      }),
    ).expect(202);
    await ctx.queue.drain();
    expect((await requestByKey(keys.coupon)).status).toBe('in_review');
    const code = (await codeOf(keys.coupon)).body as RequestCodeDto;
    expect(code.links?.find((link) => link.ref === '13')?.state).toBe('closed');
  });

  it('ignores pull request news older than what it already has (late deliveries)', async () => {
    const { key } = await createRequest(team.client_owner, { title: 'Add a size guide' });
    await approve(key);
    // GitHub delivered the close (12:05) before the opening (12:00).
    await deliver(
      'pull_request',
      pullRequest(WEB, 'closed', {
        number: 15,
        title: `${key} size guide`,
        state: 'closed',
        updatedAt: '2026-12-23T12:05:00Z',
      }),
    ).expect(202);
    await ctx.queue.drain();
    await deliver(
      'pull_request',
      pullRequest(WEB, 'opened', {
        number: 15,
        title: `${key} size guide`,
        updatedAt: '2026-12-23T12:00:00Z',
      }),
    ).expect(202);
    await ctx.queue.drain();
    const code = (await codeOf(key)).body as RequestCodeDto;
    expect(code.links?.find((link) => link.ref === '15')?.state).toBe('closed');
    expect((await requestByKey(key)).status).toBe('approved');
    expect(await PullRequest.findOne({ number: 15 }).lean()).toMatchObject({ state: 'closed' });
  });

  it('never moves unapproved work', async () => {
    await deliver(
      'push',
      push(WEB, 'main', [{ id: sha(401), message: `${keys.waiting} logo size` }]),
    ).expect(202);
    await ctx.queue.drain();
    const req = await requestByKey(keys.waiting);
    expect(req.status).toBe('requested');
    expect(req.code.commits).toBe(1);
  });

  it('marks commits removed by a force-push, leaves the card and tells the leads', async () => {
    fake.setForcePushRemoved(WEB.fullName, [sha(301)]);
    await deliver('push', {
      ...push(WEB, 'feature/tracking', [{ id: sha(305), message: 'rewrite' }]),
      forced: true,
      before: sha(301),
    }).expect(202);
    await ctx.queue.drain();
    const code = (await codeOf(keys.twoRepos)).body as RequestCodeDto;
    expect(code.links?.find((link) => link.ref === sha(301))?.state).toBe('removed');
    expect((await requestByKey(keys.twoRepos)).status).toBe('done');
    const notes = await authed(ctx, team.tech_lead.token).get(`${API}/notifications`).expect(200);
    expect(
      (notes.body.notifications as { type: string }[]).some((n) => n.type === 'code.force_push'),
    ).toBe(true);
  });

  it('follows renames by GitHub’s numeric id', async () => {
    await deliver('repository', {
      action: 'renamed',
      repository: { ...repoPayload(WEB), full_name: 'verma-digital/shopkart-storefront' },
      installation: { id: INSTALLATION },
    }).expect(202);
    await ctx.queue.drain();
    const repo = await Repository.findById(webRepoId);
    expect(repo?.fullName).toBe('verma-digital/shopkart-storefront');
    expect(repo?.htmlUrl).toBe('https://github.com/verma-digital/shopkart-storefront');
  });
});

describe('who sees code (row: see commits, pull requests and files)', () => {
  it('the team sees commits and pull requests', async () => {
    const res = await codeOf(keys.whatsapp, team.developer);
    const code = res.body as RequestCodeDto;
    expect(code.links?.map((link) => link.kind).sort()).toEqual(['commit', 'pull_request']);
    expect(code.links?.find((link) => link.kind === 'commit')).toMatchObject({
      title: `${keys.whatsapp}: floating chat button`,
      author: 'neha-dev',
      url: expect.stringMatching(/^https:\/\/github\.com\/verma-digital\/shopkart-web\/commit\//),
    });
  });

  it('clients get a summary only: no messages, titles, authors or links', async () => {
    for (const client of [team.client_owner, team.client_member]) {
      const res = await codeOf(keys.whatsapp, client);
      expect(res.status).toBe(200);
      const code = res.body as RequestCodeDto;
      expect(code.links).toBeNull();
      expect(code.counts).toEqual({ commits: 1, pullRequests: 1 });
      expect(code.progress).toEqual([
        expect.objectContaining({ label: 'Web app', progress: 'merged' }),
      ]);
      const text = JSON.stringify(res.body);
      expect(text).not.toContain('floating chat button');
      expect(text).not.toContain('neha-dev');
      expect(text).not.toContain('github.com');
    }
    await as(team.client_owner).get(`${projectUrl()}/commits`).expect(403);
  });

  it('other projects get 404', async () => {
    await as(other.project_manager)
      .get(`${projectUrl()}/requests/${keys.whatsapp}/code`)
      .expect(404);
  });

  it('a developer limited to some repositories sees only those', async () => {
    await as(team.developer)
      .patch(`${projectUrl()}/members/${team.developer.user.id}/repositories`)
      .send({ repoIds: [apiRepoId] })
      .expect(403);
    await as(team.tech_lead)
      .patch(`${projectUrl()}/members/${team.client_member.user.id}/repositories`)
      .send({ repoIds: [apiRepoId] })
      .expect(400);
    await as(team.tech_lead)
      .patch(`${projectUrl()}/members/${team.developer.user.id}/repositories`)
      .send({ repoIds: [apiRepoId] })
      .expect(200);

    const repos = (await as(team.developer).get(`${projectUrl()}/repositories`).expect(200)).body
      .repositories as RepositoryDto[];
    expect(repos.map((repo) => repo.label)).toEqual(['API']);
    const code = (await codeOf(keys.twoRepos, team.developer)).body as RequestCodeDto;
    expect(code.links?.every((link) => link.repository.label === 'API')).toBe(true);
    const commits = (await as(team.developer).get(`${projectUrl()}/commits`).expect(200)).body
      .commits as {
      repository: { label: string };
    }[];
    expect(commits.every((commit) => commit.repository.label === 'API')).toBe(true);
    const members = (
      await authed(ctx, team.project_manager.token).get(`${projectUrl()}/members`).expect(200)
    ).body.members as { role: string; repoIds?: string[] }[];
    expect(members.find((member) => member.role === 'developer')?.repoIds).toEqual([apiRepoId]);

    await as(team.tech_lead)
      .patch(`${projectUrl()}/members/${team.developer.user.id}/repositories`)
      .send({ repoIds: [] })
      .expect(200);
  });
});

describe('linking by hand', () => {
  it('developers link only their own assigned work; clients never', async () => {
    const body = { repositoryId: webRepoId, kind: 'commit', ref: sha(100).slice(0, 10) };
    await as(team.developer)
      .post(`${projectUrl()}/requests/${keys.search}/code`)
      .send(body)
      .expect(403);
    await as(team.client_owner)
      .post(`${projectUrl()}/requests/${keys.search}/code`)
      .send(body)
      .expect(403);

    const current = await requestByKey(keys.search);
    await authed(ctx, team.project_manager.token)
      .patch(`${projectUrl()}/requests/${keys.search}`)
      .send({ version: current.version, assigneeIds: [team.developer.user.id] })
      .expect(200);
    const res = await as(team.developer)
      .post(`${projectUrl()}/requests/${keys.search}/code`)
      .send(body);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    expect(
      (res.body as RequestCodeDto).links?.some(
        (link) => link.ref === sha(100) && link.source === 'manual',
      ),
    ).toBe(true);
    const twice = await as(team.developer)
      .post(`${projectUrl()}/requests/${keys.search}/code`)
      .send(body);
    expect(twice.status).toBe(409);
  });

  it('finds pull requests on GitHub when they are not known yet', async () => {
    fake.setPull(APIREPO.fullName, {
      number: 21,
      title: 'Search index',
      body: '',
      state: 'open',
      draft: false,
      baseBranch: 'main',
      headBranch: 'search-index',
      authorLogin: 'ravi-lead',
      mergedAt: null,
      closedAt: null,
      updatedAt: '2026-12-23T09:00:00Z',
    });
    const res = await as(team.tech_lead)
      .post(`${projectUrl()}/requests/${keys.search}/code`)
      .send({ repositoryId: apiRepoId, kind: 'pull_request', ref: '#21' })
      .expect(201);
    expect((res.body as RequestCodeDto).links?.find((link) => link.ref === '21')).toMatchObject({
      state: 'open',
      title: 'Search index',
    });
    await as(team.tech_lead)
      .post(`${projectUrl()}/requests/${keys.search}/code`)
      .send({ repositoryId: apiRepoId, kind: 'pull_request', ref: '#99' })
      .expect(404);
  });

  it('an unlinked commit is never linked again automatically', async () => {
    const code = (await codeOf(keys.coupon, team.tech_lead)).body as RequestCodeDto;
    const imported = code.links?.find((link) => link.ref === sha(100));
    expect(imported).toBeTruthy();
    await as(team.tech_lead)
      .delete(`${projectUrl()}/requests/${keys.coupon}/code/${imported?.id ?? ''}`)
      .expect(200);
    await deliver(
      'push',
      push(WEB, 'main', [{ id: sha(100), message: `${keys.coupon}: first coupon fix` }]),
    ).expect(202);
    await ctx.queue.drain();
    const after = (await codeOf(keys.coupon, team.tech_lead)).body as RequestCodeDto;
    expect(after.links?.some((link) => link.ref === sha(100))).toBe(false);
  });
});

describe('after downtime and uninstalling', () => {
  it('catch-up finds a pull request merged while Teevrakarya was down', async () => {
    const before = await requestByKey(keys.search);
    expect(before.status).not.toBe('done');
    await Repository.updateOne(
      { _id: apiRepoId },
      { $set: { lastEventAt: new Date('2026-12-22T00:00:00Z') } },
    );
    fake.setPull(APIREPO.fullName, {
      number: 22,
      title: `${keys.search} cache results`,
      body: '',
      state: 'merged',
      draft: false,
      baseBranch: 'main',
      headBranch: 'cache',
      authorLogin: 'neha-dev',
      mergedAt: '2026-12-23T08:00:00Z',
      closedAt: '2026-12-23T08:00:00Z',
      updatedAt: '2026-12-23T08:00:00Z',
    });
    await as(team.project_manager)
      .post(`${projectUrl()}/repositories/${apiRepoId}/sync`)
      .expect(202);
    await ctx.queue.drain();
    // Web already had a merged pull request (imported on connect); now the API one merged too.
    const code = (await codeOf(keys.search)).body as RequestCodeDto;
    expect(code.progress.map((repo) => [repo.label, repo.progress])).toEqual([
      ['API', 'merged'],
      ['Web app', 'merged'],
    ]);
    expect((await requestByKey(keys.search)).status).toBe('done');
  });

  it('uninstalling the app disconnects its repositories; links stay, read-only', async () => {
    await deliver('installation', { action: 'deleted', installation: { id: INSTALLATION } }).expect(
      202,
    );
    await ctx.queue.drain();
    const repos = (await as(team.project_manager).get(`${projectUrl()}/repositories`).expect(200))
      .body.repositories as RepositoryDto[];
    expect(repos.every((repo) => repo.disconnectedAt !== null && !repo.can.manage)).toBe(true);
    const code = (await codeOf(keys.whatsapp)).body as RequestCodeDto;
    expect(code.links?.length).toBeGreaterThan(0);
    expect(code.links?.every((link) => !link.canUnlink)).toBe(true);
    // New activity on a disconnected repository is ignored.
    await deliver(
      'push',
      push(WEB, 'main', [{ id: sha(901), message: `${keys.coupon} after uninstall` }]),
    ).expect(202);
    await ctx.queue.drain();
    expect(await CodeLink.exists({ ref: sha(901) })).toBeNull();
  });

  it('tech leads see code events in their history; clients never do', async () => {
    const tl = await as(team.tech_lead).get(`${projectUrl()}/history?limit=100`).expect(200);
    const actions = (tl.body.events as { action: string }[]).map((event) => event.action);
    expect(actions).toEqual(
      expect.arrayContaining(['code.linked', 'repo.connected', 'request.moved']),
    );
    const client = await as(team.client_owner).get(`${projectUrl()}/history?limit=100`).expect(200);
    const clientActions = (client.body.events as { action: string }[]).map((event) => event.action);
    expect(
      clientActions.some((action) => action.startsWith('code.') || action.startsWith('repo.')),
    ).toBe(false);
  });
});
