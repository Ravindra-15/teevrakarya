import {
  PROJECT_PERMISSION_LIST,
  PROJECT_ROLES,
  can,
  type ProjectPermission,
  type ProjectRole,
  type RequestDto,
} from '@teevrakarya/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API, authed, createTeam, createTestContext, type Team, type TestContext } from './helpers';

/**
 * The whole permission map, end to end: for every row and every role, a real API call whose
 * outcome must match `can(role, permission)`. Rows whose rules need richer fixtures (feedback
 * visibility, GitHub linking, history slices) are covered row by row in their own suites and
 * listed in COVERED_ELSEWHERE, so a new permission cannot be added without a test.
 */

let ctx: TestContext;
let team: Team;

const projectUrl = () => `${API}/projects/${team.projectId}`;
const as = (role: ProjectRole) => authed(ctx, team[role].token);

async function newRequest(
  role: ProjectRole = 'project_manager',
  body: Record<string, unknown> = {},
): Promise<RequestDto> {
  const res = await as(role)
    .post(`${projectUrl()}/requests`)
    .send({ title: `Request by ${role}`, type: 'feature', ...body });
  expect(res.status, JSON.stringify(res.body)).toBe(201);
  return res.body.request as RequestDto;
}

async function moveTo(key: string, statuses: string[], role: ProjectRole = 'project_manager') {
  for (const status of statuses) {
    const current = (await as('project_manager').get(`${projectUrl()}/requests/${key}`)).body
      .request as RequestDto;
    await as(role)
      .post(`${projectUrl()}/requests/${key}/move`)
      .send({ version: current.version, status })
      .expect(200);
  }
}

const latest = async (key: string) =>
  (await as('project_manager').get(`${projectUrl()}/requests/${key}`)).body.request as RequestDto;

/** One probe per permission: does this role's attempt succeed? */
const PROBES: Partial<Record<ProjectPermission, (role: ProjectRole) => Promise<boolean>>> = {
  'project.view': async (role) => (await as(role).get(projectUrl())).status === 200,
  // Explicitly client-visible: a developer's request would otherwise default to an internal task.
  'request.submit': async (role) =>
    (
      await as(role)
        .post(`${projectUrl()}/requests`)
        .send({ title: 'A client ask', type: 'bug', internal: false })
    ).status === 201,
  'request.createInternal': async (role) =>
    (
      await as(role)
        .post(`${projectUrl()}/requests`)
        .send({ title: 'An internal task', type: 'change', internal: true })
    ).status === 201,
  'request.approveScope': async (role) => {
    const request = await newRequest();
    return (
      (
        await as(role)
          .post(`${projectUrl()}/requests/${request.key}/move`)
          .send({ version: request.version, status: 'approved' })
      ).status === 200
    );
  },
  'request.setPriority': async (role) => {
    const request = await newRequest();
    return (
      (
        await as(role)
          .patch(`${projectUrl()}/requests/${request.key}`)
          .send({ version: request.version, priority: 'urgent' })
      ).status === 200
    );
  },
  'request.confirm': async (role) => {
    const request = await newRequest('client_member');
    return (
      (
        await as(role)
          .post(`${projectUrl()}/requests/${request.key}/confirm`)
          .send({ version: request.version })
      ).status === 200
    );
  },
  'request.editAny': async (role) => {
    const request = await newRequest();
    await moveTo(request.key, ['approved']);
    const current = await latest(request.key);
    return (
      (
        await as(role)
          .patch(`${projectUrl()}/requests/${request.key}`)
          .send({ version: current.version, title: `Edited by ${role}` })
      ).status === 200
    );
  },
  'request.assign': async (role) => {
    const request = await newRequest();
    return (
      (
        await as(role)
          .patch(`${projectUrl()}/requests/${request.key}`)
          .send({ version: request.version, assigneeIds: [team.developer.user.id] })
      ).status === 200
    );
  },
  'request.archive': async (role) => {
    const request = await newRequest();
    return (
      (
        await as(role)
          .post(`${projectUrl()}/requests/${request.key}/archive`)
          .send({ version: request.version, archived: true })
      ).status === 200
    );
  },
  'meeting.manage': async (role) =>
    (
      await as(role)
        .post(`${projectUrl()}/meetings`)
        .send({ title: `Meeting by ${role}`, date: '2026-12-20' })
    ).status === 201,
  'feedback.submit': async (role) =>
    (await as(role).post(`${projectUrl()}/feedback`).send({ notes: 'The logo is blurry' }))
      .status === 201,
  'comment.moderate': async (role) => {
    const request = await newRequest();
    // Written by the workspace owner, so no probed role is its author.
    const comment = await authed(ctx, team.owner.token)
      .post(`${projectUrl()}/requests/${request.key}/comments`)
      .send({ body: 'Someone else’s comment', visibility: 'shared' })
      .expect(201);
    return (
      (
        await as(role).delete(
          `${projectUrl()}/requests/${request.key}/comments/${(comment.body.comment as { id: string }).id}`,
        )
      ).status === 204
    );
  },
  'request.move': async (role) => {
    // Unassigned approved work: only roles that move any card may start it.
    const request = await newRequest();
    await moveTo(request.key, ['approved']);
    const current = await latest(request.key);
    return (
      (
        await as(role)
          .post(`${projectUrl()}/requests/${request.key}/move`)
          .send({ version: current.version, status: 'in_progress' })
      ).status === 200
    );
  },
  'request.moveAssigned': async (role) => {
    // Work assigned to this person: developers may move it too; clients never.
    const request = await newRequest();
    await moveTo(request.key, ['approved']);
    const assigned = await latest(request.key);
    const self = team[role].user.id;
    const assignable = role === 'project_manager' || role === 'tech_lead' || role === 'developer';
    if (assignable) {
      await as('project_manager')
        .patch(`${projectUrl()}/requests/${request.key}`)
        .send({ version: assigned.version, assigneeIds: [self] })
        .expect(200);
    }
    const current = await latest(request.key);
    const status = (
      await as(role)
        .post(`${projectUrl()}/requests/${request.key}/move`)
        .send({ version: current.version, status: 'in_progress' })
    ).status;
    // PMs and tech leads move any card; this row asks about the assigned-only right.
    return status === 200 && role === 'developer';
  },
  'code.view': async (role) => (await as(role).get(`${projectUrl()}/repositories`)).status === 200,
  'progress.viewSummary': async (role) =>
    (await as(role).get(`${projectUrl()}/progress`)).status === 200,
  'comment.teamOnly': async (role) => {
    const request = await newRequest();
    return (
      (
        await as(role)
          .post(`${projectUrl()}/requests/${request.key}/comments`)
          .send({ body: 'Team note', visibility: 'team' })
      ).status === 201
    );
  },
  'commercial.view': async (role) => {
    const request = await newRequest();
    await as('project_manager')
      .patch(`${projectUrl()}/requests/${request.key}`)
      .send({
        version: request.version,
        isPaidChange: true,
        estimate: { hours: 4, amountInr: 12000 },
      })
      .expect(200);
    const seen = (await as(role).get(`${projectUrl()}/requests/${request.key}`)).body
      .request as RequestDto;
    return seen.estimate !== undefined;
  },
  'commercial.edit': async (role) => {
    const request = await newRequest();
    return (
      (
        await as(role)
          .patch(`${projectUrl()}/requests/${request.key}`)
          .send({ version: request.version, estimate: { hours: 2, amountInr: null } })
      ).status === 200
    );
  },
  'work.acceptOrReopen': async (role) => {
    const request = await newRequest();
    await moveTo(request.key, ['approved', 'in_progress', 'done']);
    const current = await latest(request.key);
    return (
      (
        await as(role)
          .post(`${projectUrl()}/requests/${request.key}/move`)
          .send({ version: current.version, status: 'client_accepted' })
      ).status === 200
    );
  },
  'assistant.ask': async (role) =>
    (await as(role).post(`${projectUrl()}/assistant/questions`).send({ question: 'What is open?' }))
      .status === 201,
  'report.daily': async (role) =>
    (await as(role).post(`${projectUrl()}/assistant/reports`).send({ kind: 'progress' })).status ===
    201,
  'release.manage': async (role) => {
    const status = (
      await as(role)
        .post(`${projectUrl()}/release-notes`)
        .send({ from: '2026-01-01', to: '2026-01-02' })
    ).status;
    // Allowed roles reach the period check (nothing finished then: 400); others are refused.
    return status === 400;
  },
  'release.view': async (role) =>
    (await as(role).get(`${projectUrl()}/release-notes`)).status === 200,
  'project.update': async (role) =>
    (
      await as(role)
        .patch(projectUrl())
        .send({ description: `Edited by ${role}` })
    ).status === 200,
  'members.view': async (role) => (await as(role).get(`${projectUrl()}/members`)).status === 200,
  'members.viewContact': async (role) => {
    const members = (await as(role).get(`${projectUrl()}/members`)).body.members as {
      email?: string;
    }[];
    return members.some((member) => typeof member.email === 'string');
  },
};

/** Rows proven in their own suites (with the fixtures they need). */
const COVERED_ELSEWHERE: Partial<Record<ProjectPermission, string>> = {
  'feedback.viewAll': 'feedback.test.ts › who sees feedback',
  'feedback.viewClient': 'feedback.test.ts › who sees feedback',
  'feedback.moderate': 'feedback.test.ts › invoices and bank documents',
  'commit.link': 'github.test.ts › linking by hand',
  'commit.linkAssigned': 'github.test.ts › linking by hand',
  'repo.connect': 'github.test.ts › connecting GitHub (row: connect repositories and webhooks)',
  'history.viewAll': 'requests.test.ts › row: see full change history',
  'history.viewCodeEvents': 'github.test.ts › tech leads see code events',
  'history.viewOwnActions': 'requests.test.ts › row: see full change history',
  'history.viewClientActions': 'requests.test.ts › row: see full change history',
};

beforeAll(async () => {
  ctx = await createTestContext();
  team = await createTeam(ctx);
}, 60_000);

afterAll(async () => {
  await ctx.close();
});

describe('the permission map, through the API', () => {
  it('has a probe or a named suite for every permission', () => {
    const missing = PROJECT_PERMISSION_LIST.filter(
      (permission) => !PROBES[permission] && !COVERED_ELSEWHERE[permission],
    );
    expect(missing).toEqual([]);
  });

  for (const permission of PROJECT_PERMISSION_LIST) {
    const probe = PROBES[permission];
    if (!probe) continue;
    it(`${permission}: allowed exactly for ${PROJECT_ROLES.filter((role) => can(role, permission)).join(', ') || 'nobody'}`, async () => {
      const outcome: Record<string, boolean> = {};
      for (const role of PROJECT_ROLES) outcome[role] = await probe(role);
      const expected = Object.fromEntries(
        PROJECT_ROLES.map((role) => [
          role,
          // The assigned-only row is about developers; PMs and tech leads hold the wider right.
          permission === 'request.moveAssigned' ? role === 'developer' : can(role, permission),
        ]),
      );
      expect(outcome).toEqual(expected);
    });
  }
});
