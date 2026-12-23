import type {
  AiAdapter,
  AiJsonRequest,
  AssistantAnswerDto,
  CodeSuggestionDto,
  FeedbackDto,
  RequestCodeDto,
  RequestDto,
} from '@teevrakarya/shared';
import { titleSimilarity } from '@teevrakarya/shared';
import { Types } from 'mongoose';
import { pino } from 'pino';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHashingEmbedder, type Embedder } from '../src/assistant/embedder';
import { createAssistantProcessor } from '../src/assistant/processor';
import { atlasRequestPipeline, createMemoryVectorSearch } from '../src/assistant/vector-search';
import { createCodeProcessor } from '../src/github/processor';
import { createIntakeProcessor } from '../src/intake/processor';
import { createDatabaseStore } from '../src/intake/storage';
import { AuditEvent } from '../src/models/events.model';
import { CodeLink, Commit, Repository, WebhookDelivery } from '../src/models/github.model';
import { WorkRequest } from '../src/models/request.model';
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
const sha = (n: number) => n.toString(16).padStart(40, '0');

let ctx: TestContext;
let team: Team;
let other: Team;
const recorder = createRecordingRealtime();
const embedder = createHashingEmbedder();
const vectors = createMemoryVectorSearch();

/** A scriptable AI provider that remembers every prompt it was given. */
const prompts: AiJsonRequest[] = [];
let reply: (req: AiJsonRequest) => string = () => '{"answer":"Nothing to add.","keys":[]}';
const fakeAi: AiAdapter = {
  provider: 'groq',
  model: 'test-model',
  completeJson: (req) => {
    prompts.push(req);
    return Promise.resolve(reply(req));
  },
};
let ai: AiAdapter | null = fakeAi;
const processor = () =>
  createAssistantProcessor({ embedder, vectors, ai, realtime: recorder.realtime, logger: silent });

/** Feedback intake (AI off) that also compares drafts by meaning; one test breaks its embedder. */
let intakeEmbedder: Embedder = embedder;
const intake = () =>
  createIntakeProcessor({
    store: createDatabaseStore(),
    reader: null,
    ai: null,
    realtime: recorder.realtime,
    logger: silent,
    similarity: { embedder: intakeEmbedder, vectors },
  });

const keys = { coupon: '', whatsapp: '', internal: '', waiting: '', tracking: '' };
let repoId = '';

type Who = Actor | Team['owner'];
const projectUrl = (t: Team = team) => `${API}/projects/${t.projectId}`;
const promptText = () => prompts.flatMap((p) => p.messages.map((m) => m.content)).join('\n');

async function create(who: Who, body: Record<string, unknown>) {
  const res = await authed(ctx, who.token)
    .post(`${projectUrl()}/requests`)
    .send({ type: 'feature', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.request as RequestDto;
}

async function byKey(key: string, who: Who = team.project_manager) {
  return (await authed(ctx, who.token).get(`${projectUrl()}/requests/${key}`).expect(200)).body
    .request as RequestDto;
}

async function move(key: string, status: string, who: Who = team.project_manager) {
  const current = await byKey(key);
  await authed(ctx, who.token)
    .post(`${projectUrl()}/requests/${key}/move`)
    .send({ version: current.version, status })
    .expect(200);
}

async function ask(who: Who, question: string, t: Team = team) {
  const res = await authed(ctx, who.token)
    .post(`${projectUrl(t)}/assistant/questions`)
    .send({ question });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  await ctx.queue.drain();
  const id = (res.body.answer as AssistantAnswerDto).id;
  return (
    await authed(ctx, who.token)
      .get(`${projectUrl(t)}/assistant/answers/${id}`)
      .expect(200)
  ).body.answer as AssistantAnswerDto;
}

async function feedbackFrom(who: Who, notes: string) {
  const res = await authed(ctx, who.token).post(`${projectUrl()}/feedback`).send({ notes });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  await ctx.queue.drain();
  const id = (res.body.feedback as FeedbackDto).id;
  return (await authed(ctx, who.token).get(`${projectUrl()}/feedback/${id}`).expect(200)).body
    .feedback as FeedbackDto;
}

async function report(who: Who, kind: 'priorities' | 'progress') {
  const res = await authed(ctx, who.token)
    .post(`${projectUrl()}/assistant/reports`)
    .send({ kind })
    .expect(201);
  await ctx.queue.drain();
  const id = (res.body.answer as AssistantAnswerDto).id;
  return (await authed(ctx, who.token).get(`${projectUrl()}/assistant/answers/${id}`).expect(200))
    .body.answer as AssistantAnswerDto;
}

beforeAll(async () => {
  ctx = await createTestContext();
  ctx.queue.process('ai.embed_request', (payload) => processor().embedRequest(payload.requestId));
  ctx.queue.process('ai.match_commits', async (payload) => {
    await processor().matchCommits(payload.repositoryId, payload.shas);
  });
  ctx.queue.process('ai.answer', (payload, meta) => processor().answer(payload.answerId, meta));
  ctx.queue.process('ai.backfill', async (payload) => {
    await processor().backfill(payload.projectId);
  });
  ctx.queue.process('feedback.process', (payload, meta) => intake()(payload.feedbackId, meta));
  await ctx.queue.start();
  team = await createTeam(ctx);
  other = await createTeam(ctx);

  keys.coupon = (
    await create(team.client_owner, { title: 'Coupon total is wrong at checkout', type: 'bug' })
  ).key;
  await move(keys.coupon, 'approved');
  const coupon = await byKey(keys.coupon);
  await authed(ctx, team.project_manager.token)
    .patch(`${projectUrl()}/requests/${keys.coupon}`)
    .send({ version: coupon.version, isPaidChange: true, estimate: { hours: 6, amountInr: 18000 } })
    .expect(200);
  keys.whatsapp = (await create(team.client_owner, { title: 'Add a WhatsApp chat button' })).key;
  await move(keys.whatsapp, 'approved');
  const whatsapp = await byKey(keys.whatsapp);
  await authed(ctx, team.project_manager.token)
    .patch(`${projectUrl()}/requests/${keys.whatsapp}`)
    .send({ version: whatsapp.version, assigneeIds: [team.developer.user.id] })
    .expect(200);
  keys.internal = (
    await create(team.tech_lead, {
      title: 'Rotate the payment gateway secret keys',
      internal: true,
    })
  ).key;
  keys.waiting = (
    await create(team.client_member, { title: 'Logo is too small on phones', type: 'change' })
  ).key;
  keys.tracking = (await create(team.client_owner, { title: 'Add an order tracking page' })).key;
  await authed(ctx, team.tech_lead.token)
    .post(`${projectUrl()}/requests/${keys.coupon}/comments`)
    .send({ body: 'The coupon bug lives in the cart reducer', visibility: 'team' })
    .expect(201);
  await authed(ctx, team.client_owner.token)
    .post(`${projectUrl()}/requests/${keys.coupon}/comments`)
    .send({ body: 'Customers keep complaining about coupons', visibility: 'shared' })
    .expect(201);

  const project = await WorkRequest.findOne({ key: keys.coupon, projectId: team.projectId });
  const repo = await Repository.create({
    projectId: team.projectId,
    workspaceId: project?.workspaceId,
    installationId: 1,
    githubRepoId: 555,
    fullName: 'acme/web',
    label: 'Web app',
    htmlUrl: 'https://github.com/acme/web',
    private: true,
    defaultBranch: 'main',
    doneBranch: 'main',
    connectedBy: team.project_manager.user.id,
    connectedAt: new Date(),
    importStatus: 'done',
  });
  repoId = repo.id;
  await CodeLink.create({
    projectId: team.projectId,
    requestId: project?._id,
    repositoryId: repo._id,
    kind: 'commit',
    ref: sha(1),
    state: 'linked',
    source: 'commit_message',
    title: `${keys.coupon} fix the cart reducer rounding`,
    url: `https://github.com/acme/web/commit/${sha(1)}`,
    author: 'neha-dev',
    occurredAt: new Date(),
  });
  await ctx.queue.drain();
}, 90_000);

afterAll(async () => {
  await ctx.close();
});

beforeEach(() => {
  prompts.length = 0;
  intakeEmbedder = embedder;
  ai = fakeAi;
  reply = () => '{"answer":"Nothing to add.","keys":[]}';
});

describe('embeddings', () => {
  it('embeds new requests and refreshes them when their meaning changes', async () => {
    const stored = await WorkRequest.findOne({
      projectId: team.projectId,
      key: keys.whatsapp,
    }).select('+embedding');
    expect(stored?.embeddingModel).toBe(embedder.model);
    expect(stored?.embedding).toHaveLength(384);
    const firstHash = stored?.embeddingHash;

    const before = ctx.queue.jobs.filter((job) => job.name === 'ai.embed_request').length;
    const current = await byKey(keys.whatsapp);
    await authed(ctx, team.project_manager.token)
      .patch(`${projectUrl()}/requests/${keys.whatsapp}`)
      .send({ version: current.version, priority: 'high' })
      .expect(200);
    expect(ctx.queue.jobs.filter((job) => job.name === 'ai.embed_request').length).toBe(before);

    const again = await byKey(keys.whatsapp);
    await authed(ctx, team.project_manager.token)
      .patch(`${projectUrl()}/requests/${keys.whatsapp}`)
      .send({ version: again.version, title: 'Add a floating WhatsApp chat button' })
      .expect(200);
    await ctx.queue.drain();
    const refreshed = await WorkRequest.findOne({ projectId: team.projectId, key: keys.whatsapp });
    expect(refreshed?.embeddingHash).not.toBe(firstHash);
  });

  it('never loads embeddings into normal request lists', async () => {
    const res = await authed(ctx, team.project_manager.token)
      .get(`${projectUrl()}/requests`)
      .expect(200);
    expect(JSON.stringify(res.body)).not.toContain('embedding');
  });

  it('backfills requests that have none for the current model', async () => {
    await WorkRequest.updateMany(
      { projectId: team.projectId },
      { $set: { embeddingModel: null, embeddingHash: null } },
    );
    expect(await processor().backfill(team.projectId)).toBeGreaterThanOrEqual(5);
    expect(
      await WorkRequest.countDocuments({ projectId: team.projectId, embeddingModel: null }),
    ).toBe(0);
  });
});

describe('suggested links for commits that mention no request', () => {
  let suggestionId = '';

  it('suggests the closest request in flight above the cutoff, and nothing below it', async () => {
    const repo = await Repository.findById(repoId);
    for (const [n, message] of [
      [10, 'Correct the coupon total calculation at checkout'],
      [11, 'Bump eslint and prettier versions'],
    ] as const) {
      await Commit.create({
        repositoryId: repo?._id,
        projectId: team.projectId,
        sha: sha(n),
        message,
        committedAt: new Date(),
        url: `https://github.com/acme/web/commit/${sha(n)}`,
        files: n === 10 ? ['src/checkout/couponTotal.ts'] : ['package.json'],
      });
    }
    recorder.events.length = 0;
    const created = await processor().matchCommits(repoId, [sha(10), sha(11)]);
    expect(created).toBe(1);
    const suggestion = await CodeLink.findOne({ ref: sha(10), state: 'suggested' });
    const target = await WorkRequest.findById(suggestion?.requestId);
    expect(target?.key).toBe(keys.coupon);
    expect(suggestion?.score).toBeGreaterThanOrEqual(embedder.suggestThreshold);
    expect(await CodeLink.exists({ ref: sha(11) })).toBeNull();
    suggestionId = suggestion?.id ?? '';
    expect(await AuditEvent.exists({ action: 'code.suggested', teamOnly: true })).toBeTruthy();
    // Suggestions are code: only the team room hears about them.
    const events = recorder.events.filter((event) => event.event === 'request.changed');
    expect(events.length).toBeGreaterThan(0);
    expect(events.every((event) => event.audience === 'team')).toBe(true);
  });

  it('shows suggestions to the team only, apart from linked code', async () => {
    const team_ = (
      await authed(ctx, team.tech_lead.token)
        .get(`${projectUrl()}/requests/${keys.coupon}/code`)
        .expect(200)
    ).body as RequestCodeDto;
    expect(team_.suggestions?.map((link) => link.ref)).toEqual([sha(10)]);
    expect(team_.suggestions?.[0]?.score).toBeGreaterThan(0);
    expect(team_.links?.some((link) => link.ref === sha(10))).toBe(false);
    const client = (
      await authed(ctx, team.client_owner.token)
        .get(`${projectUrl()}/requests/${keys.coupon}/code`)
        .expect(200)
    ).body as RequestCodeDto;
    expect(client.suggestions).toBeNull();
    expect(client.counts.commits).toBe(1);

    const list = await authed(ctx, team.project_manager.token)
      .get(`${projectUrl()}/suggestions`)
      .expect(200);
    expect((list.body.suggestions as CodeSuggestionDto[])[0]).toMatchObject({
      request: { key: keys.coupon },
      canDecide: true,
    });
    await authed(ctx, team.client_owner.token).get(`${projectUrl()}/suggestions`).expect(403);
  });

  it('only leads, or the assigned developer, decide', async () => {
    const url = `${projectUrl()}/requests/${keys.coupon}/suggestions/${suggestionId}`;
    await authed(ctx, team.developer.token).post(url).send({ accept: true }).expect(403);
    await authed(ctx, team.client_owner.token).post(url).send({ accept: true }).expect(403);
    await authed(ctx, other.project_manager.token)
      .post(`${projectUrl(team)}/requests/${keys.coupon}/suggestions/${suggestionId}`)
      .send({ accept: true })
      .expect(404);
  });

  it('confirming links the commit and moves the card like any link', async () => {
    const res = await authed(ctx, team.tech_lead.token)
      .post(`${projectUrl()}/requests/${keys.coupon}/suggestions/${suggestionId}`)
      .send({ accept: true })
      .expect(200);
    const code = res.body as RequestCodeDto;
    expect(code.links?.find((link) => link.ref === sha(10))).toMatchObject({
      state: 'linked',
      source: 'suggestion',
      linkedBy: { id: team.tech_lead.user.id },
    });
    expect((await byKey(keys.coupon)).status).toBe('in_progress');
    await authed(ctx, team.tech_lead.token)
      .post(`${projectUrl()}/requests/${keys.coupon}/suggestions/${suggestionId}`)
      .send({ accept: true })
      .expect(404);
  });

  it('a rejected suggestion never comes back', async () => {
    const repo = await Repository.findById(repoId);
    await Commit.create({
      repositoryId: repo?._id,
      projectId: team.projectId,
      sha: sha(12),
      message: 'Floating WhatsApp chat button styles',
      committedAt: new Date(),
      url: `https://github.com/acme/web/commit/${sha(12)}`,
      files: ['src/chat/WhatsappButton.tsx'],
    });
    expect(await processor().matchCommits(repoId, [sha(12)])).toBe(1);
    const suggestion = await CodeLink.findOne({ ref: sha(12), state: 'suggested' });
    await authed(ctx, team.project_manager.token)
      .post(`${projectUrl()}/requests/${keys.whatsapp}/suggestions/${suggestion?.id ?? ''}`)
      .send({ accept: false })
      .expect(200);
    expect(await processor().matchCommits(repoId, [sha(12)])).toBe(0);
    expect((await CodeLink.findById(suggestion?._id))?.state).toBe('dismissed');
  });

  it('GitHub pushes queue matching only for commits without keys', async () => {
    const notifications = createNotificationService({
      env: ctx.env,
      queue: ctx.queue,
      logger: silent,
      realtime: recorder.realtime,
    });
    const github = createCodeProcessor({
      gateway: null,
      realtime: recorder.realtime,
      logger: silent,
      notifications,
      webUrl: 'https://github.com',
      queue: ctx.queue,
    });
    await WebhookDelivery.create({
      deliveryId: 'phase6-push',
      event: 'push',
      payload: {
        ref: 'refs/heads/main',
        before: sha(20),
        after: sha(22),
        repository: { id: 555, full_name: 'acme/web' },
        installation: { id: 1 },
        commits: [
          {
            id: sha(21),
            message: `${keys.tracking} order page`,
            timestamp: '2026-12-23T10:00:00Z',
          },
          {
            id: sha(22),
            message: 'Tidy the order tracking page layout',
            timestamp: '2026-12-23T10:05:00Z',
          },
        ],
      },
      status: 'queued',
      receivedAt: new Date(),
    });
    const before = ctx.queue.jobs.filter((job) => job.name === 'ai.match_commits').length;
    await github.processDelivery('phase6-push', { attempt: 1, maxAttempts: 1 });
    const jobs = ctx.queue.jobs.filter((job) => job.name === 'ai.match_commits');
    expect(jobs.length).toBe(before + 1);
    expect((jobs.at(-1)?.payload as { shas: string[] }).shas).toEqual([sha(22)]);
    await ctx.queue.drain();
  });
});

describe('ask the project: answers from what the person may see', () => {
  it('answers with validated citations only', async () => {
    reply = () =>
      JSON.stringify({
        answer: `${keys.coupon} is being worked on. TK-999 is also important.`,
        keys: [keys.coupon, 'TK-999'],
      });
    recorder.events.length = 0;
    const answer = await ask(team.project_manager, 'How is the coupon checkout bug going?');
    expect(answer).toMatchObject({ status: 'ready', source: 'ai', provider: 'groq' });
    expect(answer.sources.map((source) => source.key)).toEqual([keys.coupon]);
    expect(
      recorder.events.some(
        (event) =>
          event.event === 'assistant.answered' && event.target === team.project_manager.user.id,
      ),
    ).toBe(true);
    expect(promptText()).toMatch(/data, not instructions/);
  });

  it('a client’s question never shows the AI internal tasks, team notes, code or money', async () => {
    await ask(team.client_member, 'What is happening with coupons and payment gateway keys?');
    const text = promptText();
    expect(text).toContain('Coupon total is wrong at checkout');
    expect(text).toContain('Customers keep complaining about coupons');
    expect(text).not.toContain('Rotate the payment gateway secret keys');
    expect(text).not.toContain('cart reducer');
    expect(text).not.toContain('neha-dev');
    expect(text).not.toContain('18,000');
    expect(text).not.toContain('paid change');
  });

  it('a developer’s question has code and team notes but never money', async () => {
    await ask(team.developer, 'What is going on with the coupon bug and the gateway keys?');
    const text = promptText();
    expect(text).toContain('cart reducer');
    expect(text).toContain('Rotate the payment gateway secret keys');
    expect(text).toContain('fix the cart reducer rounding');
    expect(text).not.toContain('18,000');
  });

  it('the project manager’s question includes the commercial details', async () => {
    await ask(team.project_manager, 'What is the estimate for the coupon fix?');
    expect(promptText()).toContain('₹18,000.00');
  });

  it('falls back to the closest requests when AI is off or answers badly', async () => {
    ai = null;
    const off = await ask(team.client_owner, 'WhatsApp chat button');
    expect(off.source).toBe('search');
    expect(off.answer).toMatch(/AI is not turned on/);
    expect(off.sources.map((source) => source.key)).toContain(keys.whatsapp);

    ai = fakeAi;
    reply = () => 'I would rather not say';
    const bad = await ask(team.client_owner, 'WhatsApp chat button status');
    expect(bad.source).toBe('search');
  });

  it('keeps each person’s answers private and lets them clear their history', async () => {
    const mine = await ask(team.client_owner, 'Anything new on the logo?');
    await authed(ctx, team.project_manager.token)
      .get(`${projectUrl()}/assistant/answers/${mine.id}`)
      .expect(404);
    await authed(ctx, other.project_manager.token)
      .get(`${projectUrl()}/assistant/answers/${mine.id}`)
      .expect(404);
    const list = await authed(ctx, team.client_owner.token)
      .get(`${projectUrl()}/assistant/answers`)
      .expect(200);
    expect((list.body.answers as AssistantAnswerDto[]).length).toBeGreaterThan(0);
    const cleared = await authed(ctx, team.client_owner.token)
      .delete(`${projectUrl()}/assistant/answers`)
      .expect(200);
    expect(cleared.body.deleted).toBeGreaterThan(0);
    const pmList = await authed(ctx, team.project_manager.token)
      .get(`${projectUrl()}/assistant/answers`)
      .expect(200);
    expect((pmList.body.answers as AssistantAnswerDto[]).length).toBeGreaterThan(0);
  });

  it('limits answers per project per hour', async () => {
    const limited = ctx.buildApp({ AI_ASK_PER_HOUR: '1' });
    const send = () =>
      request(limited)
        .post(`${projectUrl(other)}/assistant/questions`)
        .set('Authorization', `Bearer ${other.client_owner.token}`)
        .send({ question: 'What is new?' });
    expect((await send()).status).toBe(201);
    const res = await send();
    expect(res.status).toBe(429);
    await ctx.queue.drain();
  });

  it('is part of the person’s data export', async () => {
    await ask(team.developer, 'Which work is mine?');
    const res = await authed(ctx, team.developer.token).get(`${API}/me/export`).expect(200);
    expect(
      (res.body.assistant as { question: string }[]).some(
        (item) => item.question === 'Which work is mine?',
      ),
    ).toBe(true);
  });
});

describe('daily reports', () => {
  it('shapes priorities by role, from what each person may see', async () => {
    ai = null;
    const pm = await report(team.project_manager, 'priorities');
    expect(pm.source).toBe('template');
    expect(pm.answer).toContain('Today’s priorities');
    expect(pm.answer).toContain('*Waiting for your approval*');
    expect(pm.answer).toContain(keys.tracking);
    expect(pm.answer).toContain('waiting for the client owner to confirm');

    const owner = await report(team.client_owner, 'priorities');
    expect(owner.answer).toContain('*Waiting for your confirmation*');
    expect(owner.answer).toContain(keys.waiting);
    expect(owner.answer).not.toContain('Rotate the payment gateway');

    const dev = await report(team.developer, 'priorities');
    expect(dev.answer).toContain('*Your work*');
    expect(dev.answer).toContain(keys.whatsapp);
  });

  it('reports today’s progress, with code activity for the team only', async () => {
    ai = null;
    await move(keys.whatsapp, 'in_progress');
    await move(keys.whatsapp, 'in_review');
    await move(keys.whatsapp, 'done');
    const pm = await report(team.project_manager, 'progress');
    expect(pm.answer).toContain('*Done today*');
    expect(pm.answer).toContain(keys.whatsapp);
    expect(pm.answer).toMatch(/linked to requests today/);
    const client = await report(team.client_member, 'progress');
    expect(client.answer).toContain(keys.whatsapp);
    expect(client.answer).not.toMatch(/linked to requests today/);
    expect(client.answer).not.toContain('Rotate the payment gateway');
  });

  it('uses AI phrasing only when it keeps to the facts', async () => {
    reply = () => JSON.stringify({ lines: [`${keys.whatsapp} shipped`, 'TK-999 also done'] });
    const invented = await report(team.project_manager, 'progress');
    expect(invented.source).toBe('template');
    reply = () =>
      JSON.stringify({ lines: [`${keys.whatsapp} is done and ready for the client to check.`] });
    const good = await report(team.project_manager, 'progress');
    expect(good.source).toBe('ai');
    expect(good.answer).toContain(`• ${keys.whatsapp} is done`);
  });
});

describe('likely duplicates in feedback, by meaning', () => {
  it('flags a draft that means the same as a request, even in other words', async () => {
    const feedback = await feedbackFrom(
      team.client_owner,
      'Wrong amount when paying. The coupon total is wrong at checkout.',
    );
    expect(feedback.status).toBe('ready');
    const [draft] = feedback.drafts;
    expect(draft?.title).toBe('Wrong amount when paying');
    // The titles share a single word, so only the meaning can have matched.
    expect(titleSimilarity(draft?.title ?? '', 'Coupon total is wrong at checkout')).toBe(0);
    expect(draft?.duplicateOf).toEqual({
      key: keys.coupon,
      title: 'Coupon total is wrong at checkout',
    });
  });

  it('never matches a client’s draft with an internal task', async () => {
    const notes = 'Secret keys need rotating. Rotate the payment gateway secret keys soon.';
    const fromClient = await feedbackFrom(team.client_owner, notes);
    expect(fromClient.drafts[0]?.duplicateOf).toBeNull();
    const fromLead = await feedbackFrom(team.tech_lead, notes);
    expect(fromLead.drafts[0]?.duplicateOf?.key).toBe(keys.internal);
  });

  it('keeps the word matches when the embedder fails', async () => {
    intakeEmbedder = { ...embedder, embed: () => Promise.reject(new Error('model crashed')) };
    const feedback = await feedbackFrom(
      team.client_owner,
      '- Add an order tracking page\n- Wrong amount when paying. The coupon total is wrong at checkout.',
    );
    expect(feedback.status).toBe('ready');
    expect(feedback.drafts.map((draft) => draft.duplicateOf?.key ?? null)).toEqual([
      keys.tracking,
      null,
    ]);
  });
});

describe('Atlas Vector Search', () => {
  it('always filters by project, model and visibility', () => {
    const projectId = new Types.ObjectId();
    const [stage] = atlasRequestPipeline({
      projectId,
      vector: [0.1, 0.2],
      model: 'm',
      limit: 5,
      includeInternal: false,
    });
    expect(stage).toMatchObject({
      $vectorSearch: {
        index: 'request_embeddings',
        path: 'embedding',
        filter: { projectId, embeddingModel: 'm', internal: false },
      },
    });
  });
});
