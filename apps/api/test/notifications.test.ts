import type { NotificationList, SendEmailJob } from '@teevrakarya/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  API,
  authed,
  createTeam,
  createTestContext,
  emailsTo,
  type Actor,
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

const projectUrl = () => `${API}/projects/${team.projectId}`;

async function notificationsOf(actor: Actor): Promise<NotificationList> {
  const res = await authed(ctx, actor.token).get(`${API}/notifications`).expect(200);
  return res.body as NotificationList;
}

async function create(actor: Actor, body: Record<string, unknown>) {
  const res = await authed(ctx, actor.token)
    .post(`${projectUrl()}/requests`)
    .send({ type: 'feature', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.request as { key: string; version: number };
}

async function move(actor: Actor, key: string, status: string, version: number) {
  const res = await authed(ctx, actor.token)
    .post(`${projectUrl()}/requests/${key}/move`)
    .send({ status, version });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body.request as { key: string; version: number };
}

const notificationEmails = (actor: Actor) =>
  emailsTo(ctx, actor.email).filter(
    (job): job is Extract<SendEmailJob, { template: 'notification' }> =>
      job.template === 'notification',
  );

describe('who gets notified', () => {
  it('assigning someone notifies them (in-app and by email), never the person who did it', async () => {
    const request = await create(team.tech_lead, {
      title: 'Build the login page',
      assigneeIds: [team.developer.user.id],
    });
    const list = await notificationsOf(team.developer);
    const mine = list.notifications.find((n) => n.requestKey === request.key);
    expect(mine).toMatchObject({
      type: 'request.assigned',
      title: `You were assigned ${request.key}`,
      readAt: null,
    });
    expect(mine?.url).toBe(`/app/projects/${team.projectId}/board?request=${request.key}`);
    expect(list.unreadCount).toBeGreaterThan(0);
    expect(
      notificationEmails(team.developer).some((job) => job.data.title.includes(request.key)),
    ).toBe(true);

    const lead = await notificationsOf(team.tech_lead);
    expect(lead.notifications.some((n) => n.requestKey === request.key)).toBe(false);
  });

  it('a client member’s request asks the client owner to confirm', async () => {
    const request = await create(team.client_member, { title: 'Add WhatsApp share button' });
    const list = await notificationsOf(team.client_owner);
    expect(list.notifications.find((n) => n.requestKey === request.key)?.type).toBe(
      'request.needs_confirmation',
    );
  });

  it('finished work notifies the client owner; finished internal tasks never notify clients', async () => {
    const request = await create(team.project_manager, { title: 'Ship the invoice page' });
    let current = await move(team.project_manager, request.key, 'approved', request.version);
    current = await move(team.project_manager, request.key, 'in_progress', current.version);
    await move(team.project_manager, request.key, 'done', current.version);
    const client = await notificationsOf(team.client_owner);
    expect(client.notifications.find((n) => n.requestKey === request.key)?.type).toBe(
      'request.done',
    );

    const task = await create(team.project_manager, {
      title: 'Internal: rotate keys',
      internal: true,
    });
    const started = await move(team.project_manager, task.key, 'in_progress', task.version);
    await move(team.project_manager, task.key, 'done', started.version);
    for (const role of ['client_owner', 'client_member'] as const) {
      const list = await notificationsOf(team[role]);
      expect(
        list.notifications.some((n) => n.requestKey === task.key),
        role,
      ).toBe(false);
      expect(JSON.stringify(list), role).not.toContain('rotate keys');
    }
  });

  it('team-only comments never notify clients; shared comments do', async () => {
    const request = await create(team.client_member, { title: 'Slow search results' });
    const url = `${projectUrl()}/requests/${request.key}/comments`;
    await authed(ctx, team.developer.token)
      .post(url)
      .send({ body: 'Index missing on name.', visibility: 'team' })
      .expect(201);
    let member = await notificationsOf(team.client_member);
    expect(
      member.notifications.some((n) => n.requestKey === request.key && n.type === 'comment.added'),
    ).toBe(false);
    expect(JSON.stringify(member)).not.toContain('Index missing');

    await authed(ctx, team.developer.token)
      .post(url)
      .send({ body: 'Looking into it today.', visibility: 'shared' })
      .expect(201);
    member = await notificationsOf(team.client_member);
    expect(
      member.notifications.find((n) => n.requestKey === request.key && n.type === 'comment.added'),
    ).toMatchObject({
      body: 'Looking into it today.',
    });
  });
});

describe('preferences and privacy', () => {
  it('turning notification emails off keeps in-app notifications', async () => {
    const fresh = await createTeam(ctx);
    await authed(ctx, fresh.developer.token)
      .patch(`${API}/me`)
      .send({ emailNotifications: false })
      .expect(200);
    const res = await authed(ctx, fresh.tech_lead.token)
      .post(`${API}/projects/${fresh.projectId}/requests`)
      .send({ title: 'Quiet assignment', type: 'bug', assigneeIds: [fresh.developer.user.id] })
      .expect(201);
    const list = await authed(ctx, fresh.developer.token).get(`${API}/notifications`).expect(200);
    expect(
      list.body.notifications.some(
        (n: { requestKey: string }) => n.requestKey === res.body.request.key,
      ),
    ).toBe(true);
    expect(notificationEmails(fresh.developer)).toHaveLength(0);
    const me = await authed(ctx, fresh.developer.token).get(`${API}/me`).expect(200);
    expect(me.body.user.emailNotifications).toBe(false);
  });

  it('people only ever see and mark their own notifications', async () => {
    const developer = await notificationsOf(team.developer);
    const ids = developer.notifications.map((n) => n.id);
    expect(ids.length).toBeGreaterThan(0);

    // Someone else tries to mark them as read: nothing happens to the developer's notifications.
    await authed(ctx, team.client_owner.token)
      .post(`${API}/notifications/read`)
      .send({ ids })
      .expect(204);
    expect((await notificationsOf(team.developer)).unreadCount).toBe(developer.unreadCount);

    await authed(ctx, team.developer.token)
      .post(`${API}/notifications/read`)
      .send({ ids: [ids[0]] })
      .expect(204);
    expect((await notificationsOf(team.developer)).unreadCount).toBe(developer.unreadCount - 1);
    await authed(ctx, team.developer.token)
      .post(`${API}/notifications/read`)
      .send({ all: true })
      .expect(204);
    expect((await notificationsOf(team.developer)).unreadCount).toBe(0);
    await authed(ctx, team.developer.token).post(`${API}/notifications/read`).send({}).expect(400);
  });
});

describe('live events published by the services', () => {
  it('internal tasks and team-only comments go to the team room only', async () => {
    const before = ctx.realtime.length;
    const task = await create(team.tech_lead, { title: 'Internal: tidy logs', internal: true });
    const normal = await create(team.client_owner, { title: 'Public request' });
    await authed(ctx, team.developer.token)
      .post(`${projectUrl()}/requests/${normal.key}/comments`)
      .send({ body: 'Team note', visibility: 'team' })
      .expect(201);

    const events = ctx.realtime.slice(before).filter((event) => event.kind === 'project');
    const audienceOf = (name: string, key: string) =>
      events.find((event) => event.event === name && (event.payload as { key: string }).key === key)
        ?.audience;
    expect(audienceOf('request.changed', task.key)).toBe('team');
    expect(audienceOf('request.changed', normal.key)).toBe('all');
    expect(audienceOf('comment.changed', normal.key)).toBe('team');
    for (const event of events) {
      expect(Object.keys(event.payload as object).sort()).toEqual(
        event.event === 'request.changed' || event.event === 'comment.changed'
          ? ['key', 'projectId']
          : ['projectId'],
      );
    }
  });

  it('removing a member revokes their live access; signing out everywhere disconnects them', async () => {
    const fresh = await createTeam(ctx);
    const before = ctx.realtime.length;
    await authed(ctx, fresh.project_manager.token)
      .delete(`${API}/projects/${fresh.projectId}/members/${fresh.developer.user.id}`)
      .expect(204);
    await authed(ctx, fresh.client_owner.token).post(`${API}/me/logout-all`).expect(204);
    const events = ctx.realtime.slice(before);
    expect(events).toContainEqual(
      expect.objectContaining({
        kind: 'revoke',
        target: fresh.developer.user.id,
        payload: fresh.projectId,
      }),
    );
    expect(events.some((event) => event.kind === 'disconnectSession')).toBe(true);
  });
});
