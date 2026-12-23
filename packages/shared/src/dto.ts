import type { BudgetStatus, ProjectPermission } from './permissions';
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
