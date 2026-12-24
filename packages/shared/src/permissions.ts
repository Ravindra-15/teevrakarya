import { PROJECT_ROLES, TEAM_ROLES, type ProjectRole, type WorkspaceRole } from './roles';

/**
 * The single source of truth for "who can do what" inside a project.
 * Every row mirrors the permission matrix in docs/PROJECT_PLAN.md section 3.
 * The API, socket handlers, worker jobs and MCP tools all check this map.
 */
export const PROJECT_PERMISSIONS = {
  /** See requests, board and progress */
  'project.view': PROJECT_ROLES,
  /** Send feedback and new requests (developers create internal tasks only) */
  'request.submit': ['project_manager', 'tech_lead', 'client_owner', 'client_member'],
  'request.createInternal': ['project_manager', 'tech_lead', 'developer'],
  /** Approve scope and set priority (the client owner confirms instead) */
  'request.approveScope': ['project_manager'],
  'request.setPriority': ['project_manager'],
  'request.confirm': ['client_owner'],
  /** Edit any request's details; assign people and due dates (others edit only their own new requests) */
  'request.editAny': ['project_manager', 'tech_lead'],
  'request.assign': ['project_manager', 'tech_lead'],
  /** Requests are archived, never deleted */
  'request.archive': ['project_manager'],
  /** Create and edit meetings (groups of feedback, e.g. "19 Dec demo") */
  'meeting.manage': ['project_manager', 'tech_lead', 'client_owner'],
  /** Send feedback (notes, screenshots, voice) that AI splits into draft requests */
  'feedback.submit': ['project_manager', 'tech_lead', 'client_owner', 'client_member'],
  /** See everyone's feedback, including uploads held back as possible invoices or bank documents */
  'feedback.viewAll': ['project_manager'],
  /** See feedback sent by the client side (the client owner confirms client members' requests) */
  'feedback.viewClient': ['client_owner'],
  /** Delete anyone's feedback or screenshots, and release a held-back screenshot */
  'feedback.moderate': ['project_manager'],
  /** Remove other people's comments */
  'comment.moderate': ['project_manager'],
  /** Move cards and link commits (developers: their own assigned work only) */
  'request.move': ['project_manager', 'tech_lead'],
  'request.moveAssigned': ['developer'],
  'commit.link': ['project_manager', 'tech_lead'],
  'commit.linkAssigned': ['developer'],
  /** Connect repositories and webhooks */
  'repo.connect': ['project_manager', 'tech_lead'],
  /** See commits, pull requests and files (clients get summaries only) */
  'code.view': ['project_manager', 'tech_lead', 'developer'],
  'progress.viewSummary': PROJECT_ROLES,
  /** Write and read team-only comments */
  'comment.teamOnly': ['project_manager', 'tech_lead', 'developer'],
  /** See estimates, budget and change cost */
  'commercial.view': ['project_manager', 'client_owner'],
  'commercial.edit': ['project_manager'],
  /** Accept or reopen finished work */
  'work.acceptOrReopen': ['client_owner'],
  /** Ask the project assistant (answers use only what this person may see) */
  'assistant.ask': PROJECT_ROLES,
  /** One-click daily reports (priorities, progress), shaped by role */
  'report.daily': PROJECT_ROLES,
  /** Draft, polish and publish client-friendly release notes */
  'release.manage': ['project_manager'],
  /** Read published release notes */
  'release.view': PROJECT_ROLES,
  /** Rename the project and edit its description */
  'project.update': ['project_manager'],
  /** See change history */
  'history.viewAll': ['project_manager'],
  'history.viewCodeEvents': ['tech_lead'],
  'history.viewOwnActions': ['developer'],
  'history.viewClientActions': ['client_owner'],
  /** Members list. Contact details (email) are for the team only. */
  'members.view': PROJECT_ROLES,
  'members.viewContact': TEAM_ROLES,
} as const satisfies Record<string, readonly ProjectRole[]>;

export type ProjectPermission = keyof typeof PROJECT_PERMISSIONS;

export const PROJECT_PERMISSION_LIST = Object.keys(PROJECT_PERMISSIONS) as ProjectPermission[];

export function can(role: ProjectRole, permission: ProjectPermission): boolean {
  return (PROJECT_PERMISSIONS[permission] as readonly ProjectRole[]).includes(role);
}

export function permissionsFor(role: ProjectRole): ProjectPermission[] {
  return PROJECT_PERMISSION_LIST.filter((permission) => can(role, permission));
}

/**
 * Invite people: project managers invite team and client, tech leads invite developers,
 * client owners invite client members. The same rule decides who can remove or re-role a member.
 */
export const INVITABLE_ROLES: Record<ProjectRole, readonly ProjectRole[]> = {
  project_manager: PROJECT_ROLES,
  tech_lead: ['developer'],
  developer: [],
  client_owner: ['client_member'],
  client_member: [],
};

export function canInviteRole(actor: ProjectRole, target: ProjectRole): boolean {
  return INVITABLE_ROLES[actor].includes(target);
}

/** Removing someone or changing their role needs invite rights over that role. */
export function canManageMemberRole(actor: ProjectRole, target: ProjectRole): boolean {
  return canInviteRole(actor, target);
}

/** Fields only commercial roles may receive. The API strips them for everyone else. */
export const COMMERCIAL_FIELDS = ['budgetStatus', 'estimate', 'changeCost'] as const;

export const BUDGET_STATUSES = ['on_track', 'at_risk', 'over'] as const;
export type BudgetStatus = (typeof BUDGET_STATUSES)[number];

export const BUDGET_STATUS_LABELS: Record<BudgetStatus, string> = {
  on_track: 'On track',
  at_risk: 'At risk',
  over: 'Over budget',
};

/** Workspace-level rights. Owners and admins create projects and invite people. */
export const WORKSPACE_PERMISSIONS = {
  'workspace.view': ['owner', 'admin', 'member'],
  'workspace.update': ['owner', 'admin'],
  'workspace.createProject': ['owner', 'admin'],
  'workspace.viewAllProjects': ['owner', 'admin'],
  'workspace.removeMembers': ['owner', 'admin'],
  'workspace.changeRoles': ['owner'],
  'workspace.transferOwnership': ['owner'],
} as const satisfies Record<string, readonly WorkspaceRole[]>;

export type WorkspacePermission = keyof typeof WORKSPACE_PERMISSIONS;

export function canInWorkspace(role: WorkspaceRole, permission: WorkspacePermission): boolean {
  return (WORKSPACE_PERMISSIONS[permission] as readonly WorkspaceRole[]).includes(role);
}

/**
 * Workspace owners and admins act as project managers on every project in their workspace.
 * Everyone else needs a project role.
 */
export function effectiveProjectRole(input: {
  workspaceRole?: WorkspaceRole | null;
  projectRole?: ProjectRole | null;
}): ProjectRole | null {
  if (input.workspaceRole === 'owner' || input.workspaceRole === 'admin') return 'project_manager';
  return input.projectRole ?? null;
}

/** An admin may remove members only; the owner may remove anyone but themselves. */
export function canRemoveWorkspaceMember(actor: WorkspaceRole, target: WorkspaceRole): boolean {
  if (target === 'owner') return false;
  if (actor === 'owner') return true;
  return actor === 'admin' && target === 'member';
}
