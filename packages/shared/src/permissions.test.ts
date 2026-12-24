import { describe, expect, it } from 'vitest';
import {
  INVITABLE_ROLES,
  can,
  canInWorkspace,
  canInviteRole,
  canRemoveWorkspaceMember,
  effectiveProjectRole,
  permissionsFor,
  type ProjectPermission,
} from './permissions';
import { PROJECT_ROLES, type ProjectRole } from './roles';

type Expect = [pm: boolean, tl: boolean, dev: boolean, clientOwner: boolean, clientMember: boolean];

/**
 * The permission matrix from docs/PROJECT_PLAN.md section 3, one row per check.
 * Columns: project manager, tech lead, developer, client owner, client member.
 */
const MATRIX: { row: string; permission: ProjectPermission; expected: Expect }[] = [
  {
    row: 'See requests, board and progress',
    permission: 'project.view',
    expected: [true, true, true, true, true],
  },
  {
    row: 'Send feedback and new requests',
    permission: 'request.submit',
    expected: [true, true, false, true, true],
  },
  {
    row: 'Developers create internal tasks only',
    permission: 'request.createInternal',
    expected: [true, true, true, false, false],
  },
  {
    row: 'Approve scope',
    permission: 'request.approveScope',
    expected: [true, false, false, false, false],
  },
  {
    row: 'Set priority',
    permission: 'request.setPriority',
    expected: [true, false, false, false, false],
  },
  {
    row: 'Client owner confirms scope',
    permission: 'request.confirm',
    expected: [false, false, false, true, false],
  },
  { row: 'Move cards', permission: 'request.move', expected: [true, true, false, false, false] },
  {
    row: 'Move own assigned work',
    permission: 'request.moveAssigned',
    expected: [false, false, true, false, false],
  },
  { row: 'Link commits', permission: 'commit.link', expected: [true, true, false, false, false] },
  {
    row: 'Link commits to own assigned work',
    permission: 'commit.linkAssigned',
    expected: [false, false, true, false, false],
  },
  {
    row: 'Connect repositories and webhooks',
    permission: 'repo.connect',
    expected: [true, true, false, false, false],
  },
  {
    row: 'See commits, pull requests and files',
    permission: 'code.view',
    expected: [true, true, true, false, false],
  },
  {
    row: 'Clients see progress summaries',
    permission: 'progress.viewSummary',
    expected: [true, true, true, true, true],
  },
  {
    row: 'Write and read team-only comments',
    permission: 'comment.teamOnly',
    expected: [true, true, true, false, false],
  },
  {
    row: 'See estimates, budget and change cost',
    permission: 'commercial.view',
    expected: [true, false, false, true, false],
  },
  {
    row: 'Accept or reopen finished work',
    permission: 'work.acceptOrReopen',
    expected: [false, false, false, true, false],
  },
  {
    row: 'See full change history',
    permission: 'history.viewAll',
    expected: [true, false, false, false, false],
  },
  {
    row: 'Tech lead sees code events in history',
    permission: 'history.viewCodeEvents',
    expected: [false, true, false, false, false],
  },
  {
    row: 'Developer sees own actions in history',
    permission: 'history.viewOwnActions',
    expected: [false, false, true, false, false],
  },
  {
    row: 'Client owner sees client actions in history',
    permission: 'history.viewClientActions',
    expected: [false, false, false, true, false],
  },
  {
    row: 'Only the team sees member contact details',
    permission: 'members.viewContact',
    expected: [true, true, true, false, false],
  },
  {
    row: 'Send feedback for AI to split into drafts',
    permission: 'feedback.submit',
    expected: [true, true, false, true, true],
  },
  {
    row: 'See everyone’s feedback, including held-back screenshots',
    permission: 'feedback.viewAll',
    expected: [true, false, false, false, false],
  },
  {
    row: 'Client owner sees the client side’s feedback',
    permission: 'feedback.viewClient',
    expected: [false, false, false, true, false],
  },
  {
    row: 'Delete anyone’s feedback; release held-back screenshots',
    permission: 'feedback.moderate',
    expected: [true, false, false, false, false],
  },
  {
    row: 'Ask the project assistant (answers use what each person may see)',
    permission: 'assistant.ask',
    expected: [true, true, true, true, true],
  },
  {
    row: 'One-click daily reports, shaped by role',
    permission: 'report.daily',
    expected: [true, true, true, true, true],
  },
  {
    row: 'Draft, polish and publish release notes',
    permission: 'release.manage',
    expected: [true, false, false, false, false],
  },
  {
    row: 'Read published release notes',
    permission: 'release.view',
    expected: [true, true, true, true, true],
  },
];

describe('project permission matrix', () => {
  it.each(MATRIX)('$row', ({ permission, expected }) => {
    PROJECT_ROLES.forEach((role, index) => {
      expect(can(role, permission), `${role} → ${permission}`).toBe(expected[index]);
    });
  });

  it('developers and tech leads never get commercial data', () => {
    expect(can('developer', 'commercial.view')).toBe(false);
    expect(can('tech_lead', 'commercial.view')).toBe(false);
    expect(can('client_member', 'commercial.view')).toBe(false);
  });

  it('clients never see code or team-only comments', () => {
    for (const role of ['client_owner', 'client_member'] as const) {
      expect(can(role, 'code.view')).toBe(false);
      expect(can(role, 'comment.teamOnly')).toBe(false);
    }
  });

  it('permissionsFor lists exactly the granted permissions', () => {
    expect(permissionsFor('client_member')).toEqual([
      'project.view',
      'request.submit',
      'feedback.submit',
      'progress.viewSummary',
      'assistant.ask',
      'report.daily',
      'release.view',
      'members.view',
    ]);
  });
});

describe('invite rights (row "Invite people")', () => {
  const expected: Record<ProjectRole, ProjectRole[]> = {
    project_manager: ['project_manager', 'tech_lead', 'developer', 'client_owner', 'client_member'],
    tech_lead: ['developer'],
    developer: [],
    client_owner: ['client_member'],
    client_member: [],
  };

  it.each(PROJECT_ROLES)('%s can invite exactly the right roles', (actor) => {
    expect([...INVITABLE_ROLES[actor]]).toEqual(expected[actor]);
    for (const target of PROJECT_ROLES) {
      expect(canInviteRole(actor, target)).toBe(expected[actor].includes(target));
    }
  });
});

describe('workspace roles', () => {
  it('owners and admins act as project managers on every project', () => {
    expect(effectiveProjectRole({ workspaceRole: 'owner' })).toBe('project_manager');
    expect(effectiveProjectRole({ workspaceRole: 'admin', projectRole: 'developer' })).toBe(
      'project_manager',
    );
  });

  it('members need a project role', () => {
    expect(effectiveProjectRole({ workspaceRole: 'member' })).toBeNull();
    expect(effectiveProjectRole({ workspaceRole: 'member', projectRole: 'tech_lead' })).toBe(
      'tech_lead',
    );
    expect(effectiveProjectRole({ projectRole: 'client_owner' })).toBe('client_owner');
  });

  it('only owners and admins create projects; only the owner changes roles', () => {
    expect(canInWorkspace('owner', 'workspace.createProject')).toBe(true);
    expect(canInWorkspace('admin', 'workspace.createProject')).toBe(true);
    expect(canInWorkspace('member', 'workspace.createProject')).toBe(false);
    expect(canInWorkspace('admin', 'workspace.changeRoles')).toBe(false);
    expect(canInWorkspace('owner', 'workspace.transferOwnership')).toBe(true);
  });

  it('admins remove members only; nobody removes the owner', () => {
    expect(canRemoveWorkspaceMember('owner', 'admin')).toBe(true);
    expect(canRemoveWorkspaceMember('admin', 'member')).toBe(true);
    expect(canRemoveWorkspaceMember('admin', 'admin')).toBe(false);
    expect(canRemoveWorkspaceMember('admin', 'owner')).toBe(false);
    expect(canRemoveWorkspaceMember('member', 'member')).toBe(false);
  });
});
