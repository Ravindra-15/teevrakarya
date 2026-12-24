import type {
  AiAdapter,
  CommentDto,
  FeatureMapDto,
  NotificationDto,
  ProjectProgressDto,
  ReleaseNoteDto,
  RequestDto,
} from '@teevrakarya/shared';
import { Types } from 'mongoose';
import { pino } from 'pino';
import sharp from 'sharp';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createReleasePolisher } from '../src/assistant/releases';
import { createAttachmentChecker } from '../src/intake/attachments';
import type { TextReader } from '../src/intake/processor';
import { createDatabaseStore } from '../src/intake/storage';
import { Upload } from '../src/models/feedback.model';
import { CodeLink, Commit, Repository } from '../src/models/github.model';
import { Comment, WorkRequest } from '../src/models/request.model';
import { createRecordingRealtime } from '../src/realtime/types';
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
type Who = Actor | Team['owner'];

/** What the fake OCR reads from each screenshot, in order. */
let ocrQueue: string[] = [];
const reader: TextReader = { read: () => Promise.resolve(ocrQueue.shift() ?? '') };
let aiReply: () => string = () => '{}';
const fakeAi: AiAdapter = {
  provider: 'groq',
  model: 'test-model',
  completeJson: () => Promise.resolve(aiReply()),
};
let ai: AiAdapter | null = fakeAi;
const recorder = createRecordingRealtime();

const projectUrl = (t: Team = team) => `${API}/projects/${t.projectId}`;
const png = (color = '#3366ff') =>
  sharp({ create: { width: 200, height: 120, channels: 3, background: color } })
    .png()
    .toBuffer();

async function create(who: Who, body: Record<string, unknown>, t: Team = team) {
  const res = await authed(ctx, who.token)
    .post(`${projectUrl(t)}/requests`)
    .send({ type: 'feature', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.request as RequestDto;
}

async function byKey(key: string, who: Who = team.project_manager) {
  return (await authed(ctx, who.token).get(`${projectUrl()}/requests/${key}`).expect(200)).body
    .request as RequestDto;
}

async function move(
  key: string,
  status: string,
  who: Who = team.project_manager,
  comment?: string,
) {
  const current = await byKey(key);
  const res = await authed(ctx, who.token)
    .post(`${projectUrl()}/requests/${key}/move`)
    .send({ version: current.version, status, ...(comment ? { comment } : {}) });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as { request: RequestDto; commentId: string | null };
}

function comment(who: Who, key: string, body: Record<string, unknown>) {
  return authed(ctx, who.token)
    .post(`${projectUrl()}/requests/${key}/comments`)
    .send({ visibility: 'shared', ...body });
}

async function comments(who: Who, key: string) {
  return (await authed(ctx, who.token).get(`${projectUrl()}/requests/${key}/comments`).expect(200))
    .body.comments as CommentDto[];
}

let shot: Buffer = Buffer.alloc(0);

function attach(who: Who, key: string, commentId: string, count = 1) {
  let req = authed(ctx, who.token).post(
    `${projectUrl()}/requests/${key}/comments/${commentId}/attachments`,
  );
  for (let index = 0; index < count; index += 1) {
    req = req.attach('files', shot, { filename: `shot-${index}.png`, contentType: 'image/png' });
  }
  return req;
}

async function notifications(who: Who) {
  return (await authed(ctx, who.token).get(`${API}/notifications`).expect(200)).body
    .notifications as NotificationDto[];
}

const keys = { done: '', accepted: '', working: '', internal: '', waiting: '', meetingId: '' };

beforeAll(async () => {
  ctx = await createTestContext();
  shot = await png();
  ctx.queue.process('comment.check_attachments', async (payload) => {
    await createAttachmentChecker({
      store: createDatabaseStore(),
      reader,
      realtime: recorder.realtime,
      logger: silent,
    })(payload.commentId);
  });
  ctx.queue.process('ai.release_notes', (payload, meta) =>
    createReleasePolisher({ ai, realtime: recorder.realtime, logger: silent })(
      payload.releaseNoteId,
      meta,
    ),
  );
  await ctx.queue.start();
  team = await createTeam(ctx);
  other = await createTeam(ctx);

  const meeting = await authed(ctx, team.project_manager.token)
    .post(`${projectUrl()}/meetings`)
    .send({ title: '19 Dec demo', date: '2026-12-19' })
    .expect(201);
  keys.meetingId = (meeting.body.meeting as { id: string }).id;

  keys.done = (
    await create(team.client_owner, {
      title: 'Coupon total is wrong at checkout',
      type: 'bug',
      meetingId: keys.meetingId,
    })
  ).key;
  keys.accepted = (
    await create(team.client_owner, {
      title: 'Add a WhatsApp chat button',
      meetingId: keys.meetingId,
    })
  ).key;
  keys.working = (await create(team.client_owner, { title: 'Show order tracking' })).key;
  keys.internal = (
    await create(team.tech_lead, { title: 'Rotate the payment gateway keys', internal: true })
  ).key;
  keys.waiting = (await create(team.client_member, { title: 'Logo is too small on phones' })).key;

  for (const key of [keys.done, keys.accepted, keys.working]) await move(key, 'approved');
  for (const key of [keys.done, keys.accepted]) {
    await move(key, 'in_progress');
    await move(key, 'done');
  }
  await move(keys.internal, 'in_progress', team.tech_lead);
  await move(keys.internal, 'done', team.tech_lead);
  await move(keys.accepted, 'client_accepted', team.client_owner, 'Looks great, thank you!');

  const working = await byKey(keys.working);
  await authed(ctx, team.project_manager.token)
    .patch(`${projectUrl()}/requests/${keys.working}`)
    .send({
      version: working.version,
      assigneeIds: [team.developer.user.id],
      isPaidChange: true,
      estimate: { hours: 6, amountInr: 18000 },
    })
    .expect(200);
  await ctx.queue.drain();
}, 90_000);

afterAll(async () => {
  await ctx.close();
});

beforeEach(() => {
  ocrQueue = [];
  ai = fakeAi;
  aiReply = () => '{}';
});

describe('accepting and reopening with a note (row: accept or reopen finished work)', () => {
  it('accepting with a note posts it as a shared comment', async () => {
    const list = await comments(team.client_member, keys.accepted);
    expect(list.map((c) => c.body)).toContain('Looks great, thank you!');
  });

  it('reopening returns the reason comment, which can then carry screenshots', async () => {
    const reopen = await move(
      keys.done,
      'in_progress',
      team.client_owner,
      'The total is still off',
    );
    expect(reopen.commentId).toBeTruthy();
    await attach(team.client_owner, keys.done, reopen.commentId ?? '', 2).expect(201);
    await ctx.queue.drain();
    const reason = (await comments(team.developer, keys.done)).find(
      (c) => c.id === reopen.commentId,
    );
    expect(reason?.attachments).toHaveLength(2);
    expect(reason?.attachments.every((a) => a.status === 'ready' && a.url)).toBe(true);
    // Back to done for the release notes below.
    await move(keys.done, 'done');
  });
});

describe('replies and mentions', () => {
  let root = '';

  it('replies go one level deep and keep the visibility of the comment they answer', async () => {
    const first = await comment(team.client_owner, keys.working, { body: 'When will this ship?' });
    expect(first.status).toBe(201);
    root = (first.body.comment as CommentDto).id;
    const reply = await comment(team.project_manager, keys.working, {
      body: 'Next week',
      parentId: root,
    });
    expect(reply.status).toBe(201);
    expect((reply.body.comment as CommentDto).parentId).toBe(root);
    await comment(team.project_manager, keys.working, {
      body: 'Too deep',
      parentId: (reply.body.comment as CommentDto).id,
    }).expect(400);
    await comment(team.project_manager, keys.working, {
      body: 'Secret reply',
      parentId: root,
      visibility: 'team',
    }).expect(400);
  });

  it('a client cannot reply to a team-only comment it cannot see (404)', async () => {
    const note = await comment(team.tech_lead, keys.working, {
      body: 'Cart reducer',
      visibility: 'team',
    });
    await comment(team.client_owner, keys.working, {
      body: 'What is this?',
      parentId: (note.body.comment as CommentDto).id,
      visibility: 'team',
    }).expect(404);
  });

  it('mentions notify only people who may read the comment, once', async () => {
    const res = await comment(team.project_manager, keys.working, {
      body: '@Client owner please check this',
      mentions: [team.client_owner.user.id, other.client_owner.user.id],
    });
    expect(res.status).toBe(201);
    const created = res.body.comment as CommentDto;
    // Someone from another project is dropped silently.
    expect(created.mentions.map((p) => p.id)).toEqual([team.client_owner.user.id]);
    const mine = await notifications(team.client_owner);
    const about = mine.filter(
      (n) => n.requestKey === keys.working && n.body.includes('please check'),
    );
    expect(about.map((n) => n.type)).toEqual(['comment.mentioned']);
    expect(
      (await notifications(other.client_owner)).some((n) => n.body.includes('please check')),
    ).toBe(false);
  });

  it('a team-only comment never mentions a client', async () => {
    const res = await comment(team.tech_lead, keys.working, {
      body: 'Ask @client later',
      visibility: 'team',
      mentions: [team.client_owner.user.id, team.developer.user.id],
    });
    expect((res.body.comment as CommentDto).mentions.map((p) => p.id)).toEqual([
      team.developer.user.id,
    ]);
    expect(
      (await notifications(team.client_owner)).some((n) => n.body.includes('Ask @client')),
    ).toBe(false);
  });
});

describe('comment screenshots', () => {
  it('only the author adds them, up to three, within the hour', async () => {
    const res = await comment(team.client_owner, keys.working, { body: 'See the screenshots' });
    const id = (res.body.comment as CommentDto).id;
    await attach(team.project_manager, keys.working, id).expect(403);
    await attach(team.client_owner, keys.working, id, 2).expect(201);
    await attach(team.client_owner, keys.working, id, 2).expect(400);
    // Mongoose keeps createdAt immutable, so age the comment directly in the collection.
    await Comment.collection.updateOne(
      { _id: new Types.ObjectId(id) },
      { $set: { createdAt: new Date(Date.now() - 2 * 3_600_000) } },
    );
    const late = await attach(team.client_owner, keys.working, id);
    expect(late.status).toBe(400);
    expect(late.body.error.code).toBe('ATTACH_WINDOW_CLOSED');
    await ctx.queue.drain();
  });

  it('rejects files that are not images', async () => {
    const res = await comment(team.client_owner, keys.working, { body: 'A file' });
    await authed(ctx, team.client_owner.token)
      .post(
        `${projectUrl()}/requests/${keys.working}/comments/${(res.body.comment as CommentDto).id}/attachments`,
      )
      .attach('files', Buffer.from('%PDF-1.7 not an image'), {
        filename: 'shot.png',
        contentType: 'image/png',
      })
      .expect(415);
  });

  it('stay with the author and managers until checked, then open through signed links', async () => {
    const res = await comment(team.client_owner, keys.working, { body: 'Broken layout' });
    const id = (res.body.comment as CommentDto).id;
    // Stop the check from running yet: the job is queued but the queue is paused by a pending OCR read.
    const uploaded = await attach(team.client_owner, keys.working, id);
    const forAuthor = (uploaded.body.comment as CommentDto).attachments[0];
    expect(forAuthor?.status).toBe('checking');
    expect(forAuthor?.url).toBeTruthy();
    await Upload.updateMany({ commentId: id }, { $set: { ocrStatus: 'pending' } });
    const forMember = (await comments(team.client_member, keys.working)).find((c) => c.id === id);
    expect(forMember?.attachments[0]).toMatchObject({ status: 'checking', url: null });

    await Upload.updateMany({ commentId: id }, { $set: { ocrStatus: 'done' } });
    const ready = (await comments(team.client_member, keys.working)).find((c) => c.id === id);
    const url = ready?.attachments[0]?.url ?? '';
    expect(url).toMatch(/^\/api\/v1\/files\//);
    const file = await request(ctx.app).get(url).expect(200);
    expect(file.headers['content-type']).toMatch(/image\/webp/);
  });

  it('holds back what looks like an invoice: project managers only, and they can release it', async () => {
    const res = await comment(team.client_owner, keys.working, { body: 'Our invoice' });
    const id = (res.body.comment as CommentDto).id;
    ocrQueue = ['TAX INVOICE\nGSTIN 29ABCDE1234F1Z5\nInvoice No 42\nAmount due ₹18,000'];
    await attach(team.client_owner, keys.working, id).expect(201);
    await ctx.queue.drain();

    const forClient = (await comments(team.client_owner, keys.working)).find((c) => c.id === id);
    expect(forClient?.attachments[0]).toMatchObject({ status: 'held', url: null });
    const forPm = (await comments(team.project_manager, keys.working)).find((c) => c.id === id);
    expect(forPm?.attachments[0]?.status).toBe('held');
    expect(forPm?.attachments[0]?.url).toBeTruthy();
    expect(
      (await notifications(team.project_manager)).some((n) => n.type === 'comment.held_attachment'),
    ).toBe(true);
    const stored = await Upload.findById(forPm?.attachments[0]?.id);
    expect(stored?.ocrText).toBeNull();

    const uploadId = forPm?.attachments[0]?.id ?? '';
    const releaseUrl = `${projectUrl()}/requests/${keys.working}/comments/${id}/attachments/${uploadId}/release`;
    await authed(ctx, team.client_owner.token).post(releaseUrl).expect(403);
    await authed(ctx, team.project_manager.token).post(releaseUrl).expect(200);
    const after = (await comments(team.client_member, keys.working)).find((c) => c.id === id);
    expect(after?.attachments[0]?.status).toBe('ready');
  });

  it('removing the comment deletes its screenshots, so their links stop working', async () => {
    const res = await comment(team.client_owner, keys.working, { body: 'Temporary' });
    const id = (res.body.comment as CommentDto).id;
    await attach(team.client_owner, keys.working, id).expect(201);
    await ctx.queue.drain();
    const url =
      (await comments(team.client_owner, keys.working)).find((c) => c.id === id)?.attachments[0]
        ?.url ?? '';
    await request(ctx.app).get(url).expect(200);
    await authed(ctx, team.client_owner.token)
      .delete(`${projectUrl()}/requests/${keys.working}/comments/${id}`)
      .expect(204);
    await request(ctx.app).get(url).expect(404);
  });
});

describe('the progress portal (row: see requests, board and progress)', () => {
  const progressOf = async (who: Who) =>
    (await authed(ctx, who.token).get(`${projectUrl()}/progress`).expect(200)).body
      .progress as ProjectProgressDto;

  it('counts progress per meeting, without internal tasks for clients', async () => {
    const client = await progressOf(team.client_owner);
    const demo = client.meetings.find((m) => m.title === '19 Dec demo');
    expect(demo).toMatchObject({ total: 2, done: 1, accepted: 1 });
    expect(client.overall.total).toBe(4);
    expect((await progressOf(team.tech_lead)).overall.total).toBe(5);
  });

  it('shows money to the project manager and the client owner only', async () => {
    expect((await progressOf(team.project_manager)).commercial).toEqual({
      paidChanges: 1,
      estimatedHours: 6,
      estimatedInr: 18000,
    });
    expect((await progressOf(team.client_owner)).commercial?.estimatedInr).toBe(18000);
    for (const who of [team.tech_lead, team.developer, team.client_member]) {
      const body = await progressOf(who);
      expect(body.commercial).toBeUndefined();
      expect(JSON.stringify(body)).not.toContain('18000');
    }
  });

  it('lists what waits for each person', async () => {
    const owner = await progressOf(team.client_owner);
    expect(owner.attention.map((group) => group.title)).toEqual(
      expect.arrayContaining(['Waiting for your confirmation', 'Ready for you to check']),
    );
    const developer = await progressOf(team.developer);
    expect(developer.attention[0]).toMatchObject({ title: 'Your work' });
    expect(developer.attention[0]?.requests.map((r) => r.key)).toEqual([keys.working]);
  });

  it('other projects get 404', async () => {
    await authed(ctx, other.client_owner.token).get(`${projectUrl()}/progress`).expect(404);
  });
});

describe('the feature map', () => {
  let webId = '';
  let apiId = '';

  beforeAll(async () => {
    const project = await WorkRequest.findOne({ projectId: team.projectId });
    const repos = await Repository.insertMany(
      ['web', 'api'].map((name, index) => ({
        projectId: team.projectId,
        workspaceId: project?.workspaceId,
        installationId: 1,
        githubRepoId: 700 + index,
        fullName: `acme/${name}`,
        label: name === 'web' ? 'Web app' : 'API',
        htmlUrl: `https://github.com/acme/${name}`,
        private: true,
        defaultBranch: 'main',
        doneBranch: 'main',
        connectedBy: team.project_manager.user.id,
        connectedAt: new Date(),
        importStatus: 'done',
      })),
    );
    webId = repos[0]?.id ?? '';
    apiId = repos[1]?.id ?? '';
    const done = await WorkRequest.findOne({ projectId: team.projectId, key: keys.done });
    const internal = await WorkRequest.findOne({ projectId: team.projectId, key: keys.internal });
    for (const [repo, request, n, file] of [
      [repos[0], done, 1, 'src/cart/coupon.ts'],
      [repos[1], done, 2, 'api/orders/total.ts'],
      [repos[1], internal, 3, 'api/payments/keys.ts'],
    ] as const) {
      await Commit.create({
        projectId: team.projectId,
        repositoryId: repo?._id,
        sha: sha(n),
        message: `Secret commit message ${n}`,
        committedAt: new Date(),
        url: `https://github.com/acme/x/commit/${sha(n)}`,
        files: [file],
        requestNumbers: [request?.number ?? 0],
        branches: ['main'],
      });
      await CodeLink.create({
        projectId: team.projectId,
        requestId: request?._id,
        repositoryId: repo?._id,
        kind: 'commit',
        ref: sha(n),
        state: 'linked',
        source: 'commit_message',
        title: `Secret commit message ${n}`,
        url: `https://github.com/acme/x/commit/${sha(n)}`,
        author: 'neha-dev',
        occurredAt: new Date(),
      });
    }
  });

  const mapOf = async (who: Who) =>
    (await authed(ctx, who.token).get(`${projectUrl()}/map`).expect(200)).body.map as FeatureMapDto;

  it('shows the team requests, repositories, commits and files', async () => {
    const map = await mapOf(team.tech_lead);
    expect(map.detail).toBe('code');
    const kinds = new Set(map.nodes.map((node) => node.kind));
    expect([...kinds].sort()).toEqual(['commit', 'file', 'repo', 'request']);
    expect(map.nodes.some((node) => node.label === 'src/cart/coupon.ts')).toBe(true);
    expect(map.links.length).toBeGreaterThan(0);
  });

  it('gives clients requests and repositories only: no commits, files or internal tasks', async () => {
    const map = await mapOf(team.client_member);
    expect(map.detail).toBe('summary');
    expect(map.nodes.every((node) => node.kind === 'request' || node.kind === 'repo')).toBe(true);
    const text = JSON.stringify(map);
    expect(text).not.toContain('Secret commit');
    expect(text).not.toContain('coupon.ts');
    expect(text).not.toContain('Rotate the payment');
    expect(map.links).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ target: `p:${webId}` }),
        expect.objectContaining({ target: `p:${apiId}` }),
      ]),
    );
  });

  it('a developer limited to some repositories sees only those', async () => {
    await authed(ctx, team.tech_lead.token)
      .patch(`${projectUrl()}/members/${team.developer.user.id}/repositories`)
      .send({ repoIds: [webId] })
      .expect(200);
    const map = await mapOf(team.developer);
    expect(map.nodes.filter((node) => node.kind === 'repo').map((node) => node.id)).toEqual([
      `p:${webId}`,
    ]);
    expect(map.nodes.some((node) => node.label.includes('api/'))).toBe(false);
  });
});

describe('release notes (rows: release.manage and release.view)', () => {
  let noteId = '';
  const notesOf = async (who: Who) =>
    (await authed(ctx, who.token).get(`${projectUrl()}/release-notes`).expect(200)).body
      .releaseNotes as ReleaseNoteDto[];
  const today = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);

  it('only project managers draft them, from work finished in the period', async () => {
    await authed(ctx, team.tech_lead.token)
      .post(`${projectUrl()}/release-notes`)
      .send({ from: weekAgo, to: today })
      .expect(403);
    await authed(ctx, team.client_owner.token)
      .post(`${projectUrl()}/release-notes`)
      .send({ from: weekAgo, to: today })
      .expect(403);
    const res = await authed(ctx, team.project_manager.token)
      .post(`${projectUrl()}/release-notes`)
      .send({ from: weekAgo, to: today });
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const note = res.body.releaseNote as ReleaseNoteDto;
    noteId = note.id;
    // Finished client work only: never the internal task or unfinished work.
    expect(note.items.map((item) => item.key).sort()).toEqual([keys.accepted, keys.done].sort());
    expect(note.status).toBe('draft');
  });

  it('says so when nothing was finished in the dates', async () => {
    await authed(ctx, team.project_manager.token)
      .post(`${projectUrl()}/release-notes`)
      .send({ from: '2025-01-01', to: '2025-01-31' })
      .expect(400);
  });

  it('drafts are invisible to everyone but project managers', async () => {
    expect(await notesOf(team.client_owner)).toEqual([]);
    expect(await notesOf(team.tech_lead)).toEqual([]);
    await authed(ctx, team.client_owner.token)
      .get(`${projectUrl()}/release-notes/${noteId}`)
      .expect(404);
    expect((await notesOf(team.project_manager)).map((n) => n.id)).toContain(noteId);
  });

  it('edits keep only requests already in the draft, and stale saves get 409', async () => {
    const [note] = await notesOf(team.project_manager);
    await authed(ctx, team.project_manager.token)
      .patch(`${projectUrl()}/release-notes/${noteId}`)
      .send({ version: note?.version, items: [{ key: keys.working, line: 'Not finished yet' }] })
      .expect(400);
    const ok = await authed(ctx, team.project_manager.token)
      .patch(`${projectUrl()}/release-notes/${noteId}`)
      .send({
        version: note?.version,
        title: 'December update',
        items: (note?.items ?? []).map((item) => ({ key: item.key, line: `${item.line}!` })),
      })
      .expect(200);
    expect((ok.body.releaseNote as ReleaseNoteDto).title).toBe('December update');
    await authed(ctx, team.project_manager.token)
      .patch(`${projectUrl()}/release-notes/${noteId}`)
      .send({ version: note?.version, title: 'Stale' })
      .expect(409);
  });

  it('AI wording is used only when it keeps the same requests', async () => {
    const polish = async () => {
      const [note] = await notesOf(team.project_manager);
      await authed(ctx, team.project_manager.token)
        .post(`${projectUrl()}/release-notes/${noteId}/polish`)
        .send({ version: note?.version })
        .expect(202);
      await ctx.queue.drain();
      return (await notesOf(team.project_manager)).find((n) => n.id === noteId);
    };
    aiReply = () => JSON.stringify({ items: [{ key: keys.done, line: 'Only one of them' }] });
    const rejected = await polish();
    expect(rejected?.source).toBe('template');
    expect(rejected?.polishError).toMatch(/changed the facts/);

    ai = null;
    expect((await polish())?.polishError).toMatch(/AI is not turned on/);

    ai = fakeAi;
    aiReply = () =>
      JSON.stringify({
        intro: 'A smoother checkout this month.',
        items: [
          { key: keys.done, line: 'Coupon codes now lower the total correctly' },
          { key: keys.accepted, line: 'You can chat with us on WhatsApp' },
        ],
      });
    const polished = await polish();
    expect(polished).toMatchObject({ source: 'ai', polishError: null, polishing: false });
    expect(polished?.intro).toBe('A smoother checkout this month.');
  });

  it('publishing shares them with everyone, tells them, and freezes them', async () => {
    const [note] = await notesOf(team.project_manager);
    await authed(ctx, team.project_manager.token)
      .post(`${projectUrl()}/release-notes/${noteId}/publish`)
      .send({ version: note?.version })
      .expect(200);
    const forClient = await notesOf(team.client_member);
    expect(forClient.map((n) => n.id)).toEqual([noteId]);
    expect(forClient[0]?.canEdit).toBe(false);
    expect(
      (await notifications(team.client_member)).some((n) => n.type === 'release.published'),
    ).toBe(true);
    const [published] = await notesOf(team.project_manager);
    await authed(ctx, team.project_manager.token)
      .patch(`${projectUrl()}/release-notes/${noteId}`)
      .send({ version: published?.version, title: 'Changed later' })
      .expect(409);
    await authed(ctx, team.project_manager.token)
      .delete(`${projectUrl()}/release-notes/${noteId}`)
      .expect(409);
    const progress = (await authed(ctx, team.client_owner.token).get(`${projectUrl()}/progress`))
      .body.progress as ProjectProgressDto;
    expect(progress.latestRelease?.id).toBe(noteId);
  });

  it('other projects get 404', async () => {
    await authed(ctx, other.project_manager.token)
      .get(`${projectUrl()}/release-notes/${noteId}`)
      .expect(404);
  });
});
