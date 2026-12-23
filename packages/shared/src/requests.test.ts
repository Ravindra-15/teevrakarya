import { describe, expect, it } from 'vitest';
import { formatDateOnly, isOverdue, isValidDateOnly, todayInTimeZone } from './format';
import { can } from './permissions';
import {
  allowedMoveTargets,
  canEditRequest,
  canReadComment,
  canViewRequest,
  canWriteComment,
  checkMove,
  initialStatus,
  isReopen,
  needsClientConfirmation,
  type MoveContext,
  type RequestStatus,
} from './requests';
import { PROJECT_ROLES, type ProjectRole } from './roles';
import { createRequestSchema, moveRequestSchema, updateRequestSchema } from './schemas/requests';

const base: Omit<MoveContext, 'role' | 'from' | 'to'> = {
  isAssignee: false,
  internal: false,
  confirmed: true,
};
const move = (
  role: ProjectRole,
  from: RequestStatus,
  to: RequestStatus,
  extra: Partial<MoveContext> = {},
) => checkMove({ ...base, role, from, to, ...extra }).ok;

describe('approving requests (row "Approve scope and set priority")', () => {
  it('only the project manager approves', () => {
    expect(move('project_manager', 'requested', 'approved')).toBe(true);
    for (const role of ['tech_lead', 'developer', 'client_owner', 'client_member'] as const) {
      expect(move(role, 'requested', 'approved'), role).toBe(false);
    }
  });

  it('waits for the client owner to confirm requests from client members', () => {
    expect(move('project_manager', 'requested', 'approved', { confirmed: false })).toBe(false);
    expect(needsClientConfirmation({ createdByRole: 'client_member', internal: false })).toBe(true);
    expect(needsClientConfirmation({ createdByRole: 'client_owner', internal: false })).toBe(false);
    expect(needsClientConfirmation({ createdByRole: 'project_manager', internal: false })).toBe(
      false,
    );
  });

  it('work cannot start before approval', () => {
    expect(move('project_manager', 'requested', 'in_progress')).toBe(false);
    expect(move('tech_lead', 'requested', 'done')).toBe(false);
  });

  it('only the PM can send an approved request back', () => {
    expect(move('project_manager', 'approved', 'requested')).toBe(true);
    expect(move('tech_lead', 'approved', 'requested')).toBe(false);
  });
});

describe('moving cards (row "Move cards and link commits")', () => {
  it('PMs and tech leads move any approved card between work columns', () => {
    for (const role of ['project_manager', 'tech_lead'] as const) {
      expect(move(role, 'approved', 'in_progress')).toBe(true);
      expect(move(role, 'in_review', 'approved')).toBe(true);
      expect(move(role, 'in_progress', 'done')).toBe(true);
    }
  });

  it('developers move only their own assigned work', () => {
    expect(move('developer', 'approved', 'in_progress')).toBe(false);
    expect(move('developer', 'approved', 'in_progress', { isAssignee: true })).toBe(true);
    expect(move('developer', 'in_progress', 'done', { isAssignee: true })).toBe(true);
    expect(move('developer', 'requested', 'approved', { isAssignee: true })).toBe(false);
  });

  it('clients never move work between team columns', () => {
    expect(move('client_owner', 'approved', 'in_progress')).toBe(false);
    expect(move('client_member', 'done', 'client_accepted')).toBe(false);
  });

  it('reordering inside a column needs the right to move that card', () => {
    expect(move('tech_lead', 'in_progress', 'in_progress')).toBe(true);
    expect(move('developer', 'in_progress', 'in_progress')).toBe(false);
    expect(move('developer', 'in_progress', 'in_progress', { isAssignee: true })).toBe(true);
    expect(move('client_owner', 'done', 'done')).toBe(false);
  });
});

describe('accepting and reopening (row "Accept or reopen finished work")', () => {
  it('only the client owner accepts finished work', () => {
    expect(move('client_owner', 'done', 'client_accepted')).toBe(true);
    for (const role of ['project_manager', 'tech_lead', 'developer', 'client_member'] as const) {
      expect(move(role, 'done', 'client_accepted'), role).toBe(false);
    }
    expect(move('client_owner', 'in_review', 'client_accepted')).toBe(false);
  });

  it('only the client owner reopens, back to In progress', () => {
    expect(move('client_owner', 'done', 'in_progress')).toBe(true);
    expect(move('client_owner', 'client_accepted', 'in_progress')).toBe(true);
    expect(move('project_manager', 'client_accepted', 'in_progress')).toBe(false);
    expect(isReopen('done', 'in_progress')).toBe(true);
    expect(isReopen('in_review', 'in_progress')).toBe(false);
  });
});

describe('internal tasks', () => {
  it('start approved, skip client acceptance and stay hidden from clients', () => {
    expect(initialStatus(true)).toBe('approved');
    expect(initialStatus(false)).toBe('requested');
    expect(move('client_owner', 'done', 'client_accepted', { internal: true })).toBe(false);
    expect(move('project_manager', 'approved', 'requested', { internal: true })).toBe(false);
    expect(canViewRequest('client_owner', true)).toBe(false);
    expect(canViewRequest('developer', true)).toBe(true);
  });
});

describe('allowedMoveTargets', () => {
  it('lists exactly the columns a person may use', () => {
    expect(allowedMoveTargets({ ...base, role: 'client_owner', from: 'done' })).toEqual([
      'in_progress',
      'client_accepted',
    ]);
    expect(
      allowedMoveTargets({ ...base, role: 'developer', from: 'in_progress', isAssignee: true }),
    ).toEqual(['approved', 'in_review', 'done']);
    expect(allowedMoveTargets({ ...base, role: 'client_member', from: 'done' })).toEqual([]);
  });
});

describe('editing and comments', () => {
  it('PMs and tech leads edit any request; creators edit while it waits', () => {
    const waiting = {
      status: 'requested' as const,
      internal: false,
      createdByRole: 'client_member' as const,
    };
    expect(
      canEditRequest({ role: 'tech_lead', isCreator: false, ...waiting, status: 'in_progress' }),
    ).toBe(true);
    expect(canEditRequest({ role: 'client_member', isCreator: true, ...waiting })).toBe(true);
    expect(
      canEditRequest({ role: 'client_member', isCreator: true, ...waiting, status: 'approved' }),
    ).toBe(false);
    expect(canEditRequest({ role: 'client_owner', isCreator: false, ...waiting })).toBe(true);
    expect(canEditRequest({ role: 'developer', isCreator: false, ...waiting })).toBe(false);
    expect(
      canEditRequest({
        role: 'developer',
        isCreator: true,
        status: 'in_progress',
        internal: true,
        createdByRole: 'developer',
      }),
    ).toBe(true);
  });

  it('team-only comments are for the team (row "Write and read team-only comments")', () => {
    for (const role of PROJECT_ROLES) {
      const team = can(role, 'comment.teamOnly');
      expect(canReadComment(role, 'team'), role).toBe(team);
      expect(canWriteComment(role, 'team', false), role).toBe(team);
      expect(canReadComment(role, 'shared'), role).toBe(true);
    }
    expect(canWriteComment('client_owner', 'shared', true)).toBe(false);
  });

  it('only the PM archives requests and moderates comments; PM, tech lead and client owner manage meetings', () => {
    const allowed = (permission: Parameters<typeof can>[1]) =>
      PROJECT_ROLES.filter((role) => can(role, permission));
    expect(allowed('request.archive')).toEqual(['project_manager']);
    expect(allowed('comment.moderate')).toEqual(['project_manager']);
    expect(allowed('request.assign')).toEqual(['project_manager', 'tech_lead']);
    expect(allowed('meeting.manage')).toEqual(['project_manager', 'tech_lead', 'client_owner']);
  });
});

describe('request schemas', () => {
  it('validate titles, dates and estimates', () => {
    expect(createRequestSchema.safeParse({ title: 'Fix login', type: 'bug' }).success).toBe(true);
    expect(createRequestSchema.safeParse({ title: 'no', type: 'bug' }).success).toBe(false);
    expect(
      createRequestSchema.safeParse({ title: 'Fix login', type: 'bug', dueDate: '2026-02-30' })
        .success,
    ).toBe(false);
    expect(
      createRequestSchema.safeParse({
        title: 'Fix login',
        type: 'change',
        estimate: { hours: null, amountInr: null },
      }).success,
    ).toBe(false);
    expect(updateRequestSchema.safeParse({ version: 3 }).success).toBe(false);
    expect(moveRequestSchema.safeParse({ version: 1, status: 'shipped' }).success).toBe(false);
  });
});

describe('date-only values', () => {
  it('are shown as written in every timezone', () => {
    expect(formatDateOnly('2026-12-25')).toBe('25 Dec 2026');
    expect(isValidDateOnly('2026-02-29')).toBe(false);
    expect(isValidDateOnly('2028-02-29')).toBe(true);
  });

  it('know today and overdue in the viewer’s timezone', () => {
    const instant = new Date('2026-12-22T20:00:00Z'); // 23 Dec in India, 22 Dec in New York
    expect(todayInTimeZone('Asia/Kolkata', instant)).toBe('2026-12-23');
    expect(todayInTimeZone('America/New_York', instant)).toBe('2026-12-22');
    expect(isOverdue('2026-12-22', 'Asia/Kolkata', instant)).toBe(true);
    expect(isOverdue('2026-12-22', 'America/New_York', instant)).toBe(false);
  });
});
