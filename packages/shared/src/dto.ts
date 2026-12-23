import type { BudgetStatus, ProjectPermission } from './permissions';
import type { CommentVisibility, RequestPriority, RequestStatus, RequestType } from './requests';
import type { ProjectRole, WorkspaceRole } from './roles';

/** Response shapes the API sends. Dates are ISO strings (UTC). */

export type AccountType = 'agency' | 'invited';

export interface UserDto {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  phone: string | null;
  country: string | null;
  timezone: string;
  accountType: AccountType;
  hasPassword: boolean;
  hasGoogle: boolean;
  /** Notification emails on or off. In-app notifications are always on. */
  emailNotifications: boolean;
  consentAt: string;
  consentVersion: string;
  createdAt: string;
}

export interface AuthResponse {
  accessToken: string;
  user: UserDto;
}

export type GoogleSignInResponse =
  | ({ status: 'signed_in' } & AuthResponse)
  | {
      status: 'needs_profile';
      pendingToken: string;
      mode: 'agency' | 'invite';
      profile: { name: string; email: string };
    };

export interface WorkspaceSummaryDto {
  id: string;
  name: string;
  role: WorkspaceRole;
  isOwner: boolean;
  createdAt: string;
}

export interface WorkspaceMemberDto {
  userId: string;
  name: string;
  email: string;
  role: WorkspaceRole;
  joinedAt: string;
  isYou: boolean;
}

export interface ProjectDto {
  id: string;
  name: string;
  description: string;
  keyPrefix: string;
  workspace: { id: string; name: string };
  role: ProjectRole;
  /** "workspace_admin" when access comes from being a workspace owner or admin. */
  access: 'member' | 'workspace_admin';
  permissions: ProjectPermission[];
  invitableRoles: ProjectRole[];
  /** Present only for roles allowed to see commercial data (PM, client owner). */
  budgetStatus?: BudgetStatus | null;
  createdAt: string;
}

export interface ProjectMemberDto {
  userId: string;
  name: string;
  /** Only sent to team roles. */
  email?: string;
  role: ProjectRole;
  source: 'member' | 'workspace_admin';
  joinedAt: string;
  isYou: boolean;
  canManage: boolean;
}

export interface InviteDto {
  id: string;
  email: string;
  role: ProjectRole;
  invitedBy: { id: string; name: string } | null;
  createdAt: string;
  expiresAt: string;
  canManage: boolean;
}

export interface InvitePreviewDto {
  workspaceName: string;
  projectName: string;
  invitedByName: string;
  role: ProjectRole;
  emailMasked: string;
  accountExists: boolean;
  expiresAt: string;
}

export interface AcceptInviteResponse {
  projectId: string;
}

export interface PersonRef {
  id: string;
  name: string;
}

export interface MeetingDto {
  id: string;
  title: string;
  /** Calendar date, YYYY-MM-DD. */
  date: string;
  requestCount: number;
  createdAt: string;
}

export interface RequestEstimate {
  hours: number | null;
  amountInr: number | null;
}

export interface RequestDto {
  id: string;
  key: string;
  number: number;
  title: string;
  description: string;
  type: RequestType;
  priority: RequestPriority;
  status: RequestStatus;
  /** Team-only task. Never sent to clients. */
  internal: boolean;
  assignees: PersonRef[];
  /** Calendar date, YYYY-MM-DD. */
  dueDate: string | null;
  meeting: { id: string; title: string; date: string } | null;
  createdBy: PersonRef | null;
  createdByRole: ProjectRole;
  needsConfirmation: boolean;
  confirmedAt: string | null;
  approvedAt: string | null;
  doneAt: string | null;
  acceptedAt: string | null;
  reopenCount: number;
  rank: number;
  version: number;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Comments this viewer can read. */
  commentCount: number;
  /** Commercial: only for the project manager and the client owner. */
  isPaidChange?: boolean;
  estimate?: RequestEstimate | null;
  /** For team members without commercial access: a paid change shows only this flag. */
  approvedChange?: boolean;
  /** What this viewer may do. The UI uses it; the server checks every action again. */
  can: {
    edit: boolean;
    assign: boolean;
    setPriority: boolean;
    confirm: boolean;
    archive: boolean;
    editCommercial: boolean;
    commentShared: boolean;
    commentTeam: boolean;
    moveTo: RequestStatus[];
  };
}

export interface CommentDto {
  id: string;
  requestId: string;
  body: string;
  visibility: CommentVisibility;
  author: (PersonRef & { role: ProjectRole | null }) | null;
  createdAt: string;
  editedAt: string | null;
  deleted: boolean;
  canEdit: boolean;
  canDelete: boolean;
}

export interface HistoryEventDto {
  id: string;
  action: string;
  actor: PersonRef | null;
  actorRole: ProjectRole | null;
  via: string;
  targetType: string;
  targetLabel: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  at: string;
}

export interface HistoryPage {
  events: HistoryEventDto[];
  /** Pass as `before` to load older events; null when there are no more. */
  nextBefore: string | null;
  /** Which slice of history this role sees. */
  scope: 'all' | 'code_and_own' | 'own' | 'client';
}
