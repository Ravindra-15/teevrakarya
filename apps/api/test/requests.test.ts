import { PROJECT_ROLES } from '@teevrakarya/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { toHistoryEventDto } from '../src/request-serializers';
import {
  API,
  authed,
  createAgency,
  createProject,
  createTeam,
  createTestContext,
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

const projectUrl = (t: Team = team) => `${API}/projects/${t.projectId}`;

async function newRequest(
  actor: Actor | Team['owner'],
  body: Record<string, unknown>,
  t: Team = team,
) {
  return authed(ctx, actor.token)
    .post(`${projectUrl(t)}/requests`)
    .send({ type: 'feature', ...body });
}

async function created(
  actor: Actor | Team['owner'],
  body: Record<string, unknown>,
  t: Team = team,
) {
  const res = await newRequest(actor, { title: 'A request', ...body }, t);
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.request as { key: string; version: number; status: string; id: string };
}

const move = (actor: Actor, key: string, body: Record<string, unknown>, t: Team = team) =>
  authed(ctx, actor.token)
    .post(`${projectUrl(t)}/requests/${key}/move`)
    .send(body);

const fetchRequest = (actor: Actor, key: string, t: Team = team) =>
  authed(ctx, actor.token).get(`${projectUrl(t)}/requests/${key}`);

describe('row: send feedback and new requests', () => {
  it.each(['project_manager', 'tech_lead', 'client_owner', 'client_member'] as const)(
    '%s can send a request, which starts as Requested',
    async (role) => {
      const request = await created(team[role], { title: `From ${role}` });
      expect(request.status).toBe('requested');
      expect(request.key).toMatch(/^TK-\d+$/);
    },
  );

  it('developers create internal tasks only, which skip approval', async () => {
    const blocked = await newRequest(team.developer, { title: 'Client-facing', internal: false });
    expect(blocked.status).toBe(403);
    const task = await newRequest(team.developer, { title: 'Refactor auth module' });
    expect(task.status).toBe(201);
    expect(task.body.request).toMatchObject({ internal: true, status: 'approved' });
  });

  it('clients cannot create internal tasks', async () => {
    const res = await newRequest(team.client_owner, { title: 'Secret task', internal: true });
    expect(res.status).toBe(403);
  });

  it('only the PM sets priority; only PM and tech lead assign; only the PM sets estimates', async () => {
    expect((await newRequest(team.tech_lead, { title: 'Urgent', priority: 'urgent' })).status).toBe(
      403,
    );
    expect(
      (await newRequest(team.project_manager, { title: 'Urgent', priority: 'urgent' })).status,
    ).toBe(201);
    expect(
      (
        await newRequest(team.client_owner, {
          title: 'Assign',
          assigneeIds: [team.developer.user.id],
        })
      ).status,
    ).toBe(403);
    expect(
      (await newRequest(team.tech_lead, { title: 'Assign', assigneeIds: [team.developer.user.id] }))
        .status,
    ).toBe(201);
    expect(
      (
        await newRequest(team.tech_lead, {
          title: 'Paid',
          isPaidChange: true,
          estimate: { hours: 8, amountInr: null },
        })
      ).status,
    ).toBe(403);
  });

  it('only team members can be assigned', async () => {
    const res = await newRequest(team.project_manager, {
      title: 'Assign a client',
      assigneeIds: [team.client_owner.user.id],
    });
    expect(res.status).toBe(400);
    expect(res.body.error.fieldErrors.assigneeIds).toBeDefined();
  });

  it('numbers requests TK-1, TK-2, ... without duplicates, even when created at the same moment', async () => {
    const fresh = await createTeam(ctx);
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        newRequest(fresh.project_manager, { title: `Parallel ${index}` }, fresh),
      ),
    );
    const keys = results.map((res) => res.body.request.key as string);
    expect(new Set(keys).size).toBe(8);
    expect([...keys].sort((a, b) => Number(a.split('-')[1]) - Number(b.split('-')[1]))).toEqual(
      Array.from({ length: 8 }, (_, index) => `TK-${index + 1}`),
    );
  });
});

describe('what each role receives', () => {
  it('internal tasks never reach clients', async () => {
    const task = await created(team.tech_lead, {
      title: 'Upgrade database driver',
      internal: true,
    });
    for (const role of ['client_owner', 'client_member'] as const) {
      const list = await authed(ctx, team[role].token).get(`${projectUrl()}/requests`).expect(200);
      expect(
        list.body.requests.some((r: { key: string }) => r.key === task.key),
        role,
      ).toBe(false);
      await fetchRequest(team[role], task.key).expect(404);
    }
    await fetchRequest(team.developer, task.key).expect(200);
  });

  it('row: estimates and change cost reach only the PM and client owner; developers see "Approved change"', async () => {
    const paid = await created(team.project_manager, {
      title: 'Add GST invoice export',
      type: 'change',
      isPaidChange: true,
      estimate: { hours: 12, amountInr: 45000 },
    });
    for (const role of PROJECT_ROLES) {
      const res = await fetchRequest(team[role], paid.key).expect(200);
      const body = res.body.request;
      if (role === 'project_manager' || role === 'client_owner') {
        expect(body.estimate, role).toEqual({ hours: 12, amountInr: 45000 });
        expect(body.isPaidChange).toBe(true);
      } else {
        expect(body, role).not.toHaveProperty('estimate');
        expect(body, role).not.toHaveProperty('isPaidChange');
        expect(JSON.stringify(res.body), role).not.toContain('45000');
        if (role === 'client_member') expect(body).not.toHaveProperty('approvedChange');
        else expect(body.approvedChange, role).toBe(true);
      }
    }
  });
});

describe('row: approve scope (client owner confirms first)', () => {
  it('a client member’s request needs the client owner’s confirmation before the PM can approve', async () => {
    const request = await created(team.client_member, {
      title: 'Change the logo colour',
      type: 'change',
    });
    const early = await move(team.project_manager, request.key, {
      status: 'approved',
      version: request.version,
    });
    expect(early.status).toBe(403);
    expect(early.body.error.code).toBe('MOVE_NOT_ALLOWED');

    await authed(ctx, team.client_member.token)
      .post(`${projectUrl()}/requests/${request.key}/confirm`)
      .send({ version: request.version })
      .expect(403);
    const confirmed = await authed(ctx, team.client_owner.token)
      .post(`${projectUrl()}/requests/${request.key}/confirm`)
      .send({ version: request.version })
      .expect(200);

    await move(team.tech_lead, request.key, {
      status: 'approved',
      version: confirmed.body.request.version,
    }).expect(403);
    const approved = await move(team.project_manager, request.key, {
      status: 'approved',
      version: confirmed.body.request.version,
    }).expect(200);
    expect(approved.body.request).toMatchObject({
      status: 'approved',
      approvedAt: expect.any(String),
    });
  });
});

describe('row: move cards (developers only their own assigned work)', () => {
  it('developers move only cards assigned to them', async () => {
    const request = await created(team.project_manager, { title: 'Build the cart page' });
    const approved = await move(team.project_manager, request.key, {
      status: 'approved',
      version: request.version,
    });
    const version = approved.body.request.version as number;

    const notMine = await move(team.developer, request.key, { status: 'in_progress', version });
    expect(notMine.status).toBe(403);
    expect(notMine.body.error.code).toBe('MOVE_NOT_ALLOWED');

    const assigned = await authed(ctx, team.tech_lead.token)
      .patch(`${projectUrl()}/requests/${request.key}`)
      .send({ version, assigneeIds: [team.developer.user.id] })
      .expect(200);
    // The response is shaped for whoever asked: the tech lead may move any approved card.
    expect(assigned.body.request.can.moveTo).toEqual(['in_progress', 'in_review', 'done']);
    const mine = await move(team.developer, request.key, {
      status: 'in_progress',
      version: assigned.body.request.version,
    }).expect(200);
    expect(mine.body.request.status).toBe('in_progress');
  });

  it('client members cannot move anything (blocked by the route guard)', async () => {
    const request = await created(team.project_manager, { title: 'Any card' });
    const res = await move(team.client_member, request.key, {
      status: 'approved',
      version: request.version,
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('FORBIDDEN');
  });
});

describe('row: accept or reopen finished work', () => {
  async function finished() {
    const request = await created(team.project_manager, { title: 'Ship the search page' });
    let version = request.version;
    for (const status of ['approved', 'in_progress', 'done']) {
      const res = await move(team.project_manager, request.key, { status, version }).expect(200);
      version = res.body.request.version as number;
    }
    return { key: request.key, version };
  }

  it('only the client owner accepts', async () => {
    const request = await finished();
    for (const role of ['project_manager', 'tech_lead', 'developer'] as const) {
      expect(
        (
          await move(team[role], request.key, {
            status: 'client_accepted',
            version: request.version,
          })
        ).status,
      ).toBe(403);
    }
    const accepted = await move(team.client_owner, request.key, {
      status: 'client_accepted',
      version: request.version,
    }).expect(200);
    expect(accepted.body.request).toMatchObject({
      status: 'client_accepted',
      acceptedAt: expect.any(String),
    });
  });

  it('reopening needs a reason, goes back to In progress and counts reopens', async () => {
    const request = await finished();
    const noReason = await move(team.client_owner, request.key, {
      status: 'in_progress',
      version: request.version,
    });
    expect(noReason.status).toBe(400);
    expect(noReason.body.error.fieldErrors.comment).toBeDefined();

    const reopened = await move(team.client_owner, request.key, {
      status: 'in_progress',
      version: request.version,
      comment: 'The search box still loses focus on mobile.',
    }).expect(200);
    expect(reopened.body.request).toMatchObject({ status: 'in_progress', reopenCount: 1 });
    const comments = await authed(ctx, team.client_member.token)
      .get(`${projectUrl()}/requests/${request.key}/comments`)
      .expect(200);
    expect(comments.body.comments.at(-1)).toMatchObject({
      body: 'The search box still loses focus on mobile.',
      visibility: 'shared',
    });
  });
});

describe('editing and edit conflicts', () => {
  it('the creator edits while the request waits; then only PM and tech lead can', async () => {
    const request = await created(team.client_member, { title: 'Typo on pricing page' });
    const edited = await authed(ctx, team.client_member.token)
      .patch(`${projectUrl()}/requests/${request.key}`)
      .send({ version: request.version, title: 'Typo on the pricing page' })
      .expect(200);
    await authed(ctx, team.developer.token)
      .patch(`${projectUrl()}/requests/${request.key}`)
      .send({ version: edited.body.request.version, title: 'Developer edit' })
      .expect(403);
    await authed(ctx, team.tech_lead.token)
      .patch(`${projectUrl()}/requests/${request.key}`)
      .send({ version: edited.body.request.version, title: 'Tech lead edit' })
      .expect(200);
  });

  it('two people saving the same version: the second gets "changed by someone else"', async () => {
    const request = await created(team.project_manager, { title: 'Shared card' });
    const first = authed(ctx, team.project_manager.token)
      .patch(`${projectUrl()}/requests/${request.key}`)
      .send({ version: request.version, title: 'First save' });
    const second = authed(ctx, team.tech_lead.token)
      .patch(`${projectUrl()}/requests/${request.key}`)
      .send({ version: request.version, title: 'Second save' });
    const statuses = (await Promise.all([first, second])).map((res) => res.status).sort();
    expect(statuses).toEqual([200, 409]);

    const stale = await move(team.project_manager, request.key, {
      status: 'approved',
      version: request.version,
    });
    expect(stale.status).toBe(409);
    expect(stale.body.error.code).toBe('VERSION_CONFLICT');
  });

  it('only the PM changes priority and estimates', async () => {
    const request = await created(team.project_manager, { title: 'Priority test' });
    await authed(ctx, team.tech_lead.token)
      .patch(`${projectUrl()}/requests/${request.key}`)
      .send({ version: request.version, priority: 'high' })
      .expect(403);
    await authed(ctx, team.client_owner.token)
      .patch(`${projectUrl()}/requests/${request.key}`)
      .send({ version: request.version, estimate: { hours: 2, amountInr: null } })
      .expect(403);
    const res = await authed(ctx, team.project_manager.token)
      .patch(`${projectUrl()}/requests/${request.key}`)
      .send({ version: request.version, priority: 'high', estimate: { hours: 2, amountInr: 5000 } })
      .expect(200);
    expect(res.body.request).toMatchObject({
      priority: 'high',
      estimate: { hours: 2, amountInr: 5000 },
    });
  });
});

describe('archiving (never hard-delete)', () => {
  it('only the PM archives; archived requests leave the board and can be restored', async () => {
    const request = await created(team.client_owner, { title: 'Old idea' });
    await authed(ctx, team.client_owner.token)
      .post(`${projectUrl()}/requests/${request.key}/archive`)
      .send({ version: request.version, archived: true })
      .expect(403);
    const archived = await authed(ctx, team.project_manager.token)
      .post(`${projectUrl()}/requests/${request.key}/archive`)
      .send({ version: request.version, archived: true })
      .expect(200);
    const board = await authed(ctx, team.client_owner.token)
      .get(`${projectUrl()}/requests`)
      .expect(200);
    expect(board.body.requests.some((r: { key: string }) => r.key === request.key)).toBe(false);
    const archivedList = await authed(ctx, team.project_manager.token)
      .get(`${projectUrl()}/requests?archived=true`)
      .expect(200);
    expect(archivedList.body.requests.some((r: { key: string }) => r.key === request.key)).toBe(
      true,
    );
    await authed(ctx, team.client_owner.token)
      .get(`${projectUrl()}/requests?archived=true`)
      .expect(403);
    await move(team.project_manager, request.key, {
      status: 'approved',
      version: archived.body.request.version,
    }).expect(400);
    await authed(ctx, team.project_manager.token)
      .post(`${projectUrl()}/requests/${request.key}/archive`)
      .send({ version: archived.body.request.version, archived: false })
      .expect(200);
  });
});

describe('row: write and read team-only comments', () => {
  it('team-only comments never reach clients; clients cannot write them', async () => {
    const request = await created(team.client_owner, { title: 'Payment page error' });
    const url = `${projectUrl()}/requests/${request.key}/comments`;
    await authed(ctx, team.developer.token)
      .post(url)
      .send({ body: 'Root cause is the retry loop.', visibility: 'team' })
      .expect(201);
    await authed(ctx, team.client_member.token)
      .post(url)
      .send({ body: 'Seen on iPhone too.', visibility: 'shared' })
      .expect(201);
    await authed(ctx, team.client_owner.token)
      .post(url)
      .send({ body: 'Sneaky', visibility: 'team' })
      .expect(403);

    for (const role of ['client_owner', 'client_member'] as const) {
      const res = await authed(ctx, team[role].token).get(url).expect(200);
      expect(
        res.body.comments.map((c: { visibility: string }) => c.visibility),
        role,
      ).toEqual(['shared']);
      expect(JSON.stringify(res.body), role).not.toContain('retry loop');
      const card = await fetchRequest(team[role], request.key);
      expect(card.body.request.commentCount, role).toBe(1);
    }
    const teamView = await authed(ctx, team.tech_lead.token).get(url).expect(200);
    expect(teamView.body.comments).toHaveLength(2);
    expect((await fetchRequest(team.tech_lead, request.key)).body.request.commentCount).toBe(2);
  });

  it('authors edit their own comments; the PM can remove anyone’s', async () => {
    const request = await created(team.client_owner, { title: 'Moderation test' });
    const url = `${projectUrl()}/requests/${request.key}/comments`;
    const comment = await authed(ctx, team.client_member.token)
      .post(url)
      .send({ body: 'Original', visibility: 'shared' })
      .expect(201);
    const id = comment.body.comment.id as string;
    await authed(ctx, team.client_owner.token)
      .patch(`${url}/${id}`)
      .send({ body: 'Edited by someone else' })
      .expect(403);
    const edited = await authed(ctx, team.client_member.token)
      .patch(`${url}/${id}`)
      .send({ body: 'Edited' })
      .expect(200);
    expect(edited.body.comment).toMatchObject({ body: 'Edited', editedAt: expect.any(String) });
    await authed(ctx, team.developer.token).delete(`${url}/${id}`).expect(403);
    await authed(ctx, team.project_manager.token).delete(`${url}/${id}`).expect(204);
    const after = await authed(ctx, team.client_member.token).get(url).expect(200);
    expect(after.body.comments[0]).toMatchObject({ deleted: true, body: '' });
  });
});

describe('meetings', () => {
  it('PM, tech lead and client owner manage meetings; everyone sees them with request counts', async () => {
    await authed(ctx, team.client_member.token)
      .post(`${projectUrl()}/meetings`)
      .send({ title: 'x', date: 'bad' })
      .expect(403);
    await authed(ctx, team.developer.token)
      .post(`${projectUrl()}/meetings`)
      .send({ title: 'Demo', date: '2026-12-19' })
      .expect(403);
    const meeting = await authed(ctx, team.client_owner.token)
      .post(`${projectUrl()}/meetings`)
      .send({ title: '19 Dec demo', date: '2026-12-19' })
      .expect(201);
    await created(team.client_member, {
      title: 'From the demo',
      meetingId: meeting.body.meeting.id,
    });
    const list = await authed(ctx, team.client_member.token)
      .get(`${projectUrl()}/meetings`)
      .expect(200);
    expect(
      list.body.meetings.find((m: { id: string }) => m.id === meeting.body.meeting.id),
    ).toMatchObject({
      title: '19 Dec demo',
      date: '2026-12-19',
      requestCount: 1,
    });

    const other = await createAgency(ctx);
    const otherProject = await createProject(ctx, other);
    const foreign = await authed(ctx, other.token)
      .post(`${API}/projects/${otherProject}/meetings`)
      .send({ title: 'Theirs', date: '2026-12-20' })
      .expect(201);
    const res = await newRequest(team.client_owner, {
      title: 'Wrong meeting',
      meetingId: foreign.body.meeting.id,
    });
    expect(res.status).toBe(400);
  });
});

describe('row: see full change history', () => {
  it('each role sees only its slice', async () => {
    const fresh = await createTeam(ctx);
    const clientRequest = await created(
      fresh.client_owner,
      { title: 'Client wants dark mode' },
      fresh,
    );
    await created(fresh.developer, { title: 'Internal: bump deps' }, fresh);
    await authed(ctx, fresh.developer.token)
      .post(`${projectUrl(fresh)}/requests/${clientRequest.key}/comments`)
      .send({ body: 'Team note', visibility: 'team' })
      .expect(201);

    const history = (actor: Actor) => authed(ctx, actor.token).get(`${projectUrl(fresh)}/history`);

    const pm = await history(fresh.project_manager).expect(200);
    expect(pm.body.scope).toBe('all');
    expect(pm.body.events.map((e: { action: string }) => e.action)).toEqual(
      expect.arrayContaining(['request.created', 'comment.created']),
    );

    // Tech leads see code events (from Phase 5) and their own actions, such as joining the project.
    const lead = await history(fresh.tech_lead).expect(200);
    expect(lead.body.scope).toBe('code_and_own');
    expect(lead.body.events.length).toBeGreaterThan(0);
    expect(
      lead.body.events.every(
        (e: { actor: { id: string } }) => e.actor.id === fresh.tech_lead.user.id,
      ),
    ).toBe(true);
    expect(JSON.stringify(lead.body)).not.toContain('Client wants dark mode');

    const dev = await history(fresh.developer).expect(200);
    expect(dev.body.scope).toBe('own');
    expect(
      dev.body.events.every(
        (e: { actor: { id: string } }) => e.actor.id === fresh.developer.user.id,
      ),
    ).toBe(true);
    expect(dev.body.events.length).toBeGreaterThanOrEqual(2);

    const client = await history(fresh.client_owner).expect(200);
    expect(client.body.scope).toBe('client');
    expect(client.body.events.length).toBeGreaterThan(0);
    for (const event of client.body.events as { actorRole: string; action: string }[]) {
      expect(['client_owner', 'client_member']).toContain(event.actorRole);
    }
    expect(JSON.stringify(client.body)).not.toContain('bump deps');

    await history(fresh.client_member).expect(403);
  });

  it('commercial values are removed for roles without commercial access', () => {
    const event = {
      _id: { toString: () => 'event-1' },
      action: 'request.updated',
      actorId: null,
      actorRole: 'project_manager',
      teamOnly: false,
      via: 'web' as const,
      targetType: 'request',
      targetId: 'r1',
      targetLabel: 'TK-9',
      before: { estimate: null, title: 'Old' },
      after: { estimate: { hours: 3, amountInr: 9000 }, title: 'New' },
      ip: null,
      at: new Date(),
      workspaceId: null,
      projectId: null,
    };
    const forDev = toHistoryEventDto(event, { userId: 'u', role: 'developer' }, new Map());
    expect(forDev.after).toEqual({ title: 'New' });
    const forPm = toHistoryEventDto(event, { userId: 'u', role: 'project_manager' }, new Map());
    expect(forPm.after).toMatchObject({ estimate: { hours: 3, amountInr: 9000 } });
  });
});

describe('isolation and route guards', () => {
  it('outsiders get 404 for requests, comments, meetings and history', async () => {
    const stranger = await createAgency(ctx);
    const request = await created(team.project_manager, { title: 'Private to this project' });
    for (const path of [
      '/requests',
      `/requests/${request.key}`,
      `/requests/${request.key}/comments`,
      '/meetings',
      '/history',
    ]) {
      const res = await authed(ctx, stranger.token).get(`${projectUrl()}${path}`);
      expect(res.status, path).toBe(404);
    }
    await authed(ctx, stranger.token)
      .post(`${projectUrl()}/requests`)
      .send({ title: 'Injected', type: 'bug' })
      .expect(404);
    await fetchRequest(team.project_manager, 'TK-999999').expect(404);
    await fetchRequest(team.project_manager, 'not-a-key').expect(404);
  });

  it('the permission guard runs before input validation', async () => {
    const res = await authed(ctx, team.client_member.token)
      .post(`${projectUrl()}/meetings`)
      .send({});
    expect(res.status).toBe(403);
  });
});
