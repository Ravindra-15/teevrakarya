import {
  INVITABLE_ROLES,
  can,
  permissionsFor,
  type InviteDto,
  type ProjectDto,
  type ProjectRole,
  type UserDto,
  type WorkspaceRole,
  type WorkspaceSummaryDto,
} from '@teevrakarya/shared';
import type { InviteDoc } from './models/invite.model';
import type { ProjectDoc } from './models/project.model';
import type { UserDoc } from './models/user.model';
import type { WorkspaceDoc } from './models/workspace.model';

/**
 * Serializers build responses from an allow-list of fields. Anything not listed here,
 * like password hashes or commercial fields for the wrong role, never reaches the browser.
 */

export function toUserDto(user: UserDoc): UserDto {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    emailVerified: Boolean(user.emailVerifiedAt),
    phone: user.phoneE164,
    country: user.country,
    timezone: user.timezone,
    accountType: user.accountType,
    hasPassword: Boolean(user.passwordHash),
    hasGoogle: Boolean(user.googleId),
    emailNotifications: user.emailNotifications !== false,
    consentAt: user.consentAt.toISOString(),
    consentVersion: user.consentVersion,
    createdAt: user.createdAt.toISOString(),
  };
}

export function toWorkspaceSummary(
  workspace: WorkspaceDoc,
  role: WorkspaceRole,
): WorkspaceSummaryDto {
  return {
    id: workspace.id,
    name: workspace.name,
    role,
    isOwner: role === 'owner',
    createdAt: workspace.createdAt.toISOString(),
  };
}

export function toProjectDto(input: {
  project: ProjectDoc;
  workspace: { id: string; name: string };
  role: ProjectRole;
  source: 'member' | 'workspace_admin';
}): ProjectDto {
  const { project, workspace, role, source } = input;
  const dto: ProjectDto = {
    id: project.id,
    name: project.name,
    description: project.description,
    keyPrefix: project.keyPrefix,
    workspace: { id: workspace.id, name: workspace.name },
    role,
    access: source,
    permissions: permissionsFor(role),
    invitableRoles: [...INVITABLE_ROLES[role]],
    createdAt: project.createdAt.toISOString(),
  };
  // Developers, tech leads and client members never receive commercial fields.
  if (can(role, 'commercial.view')) dto.budgetStatus = project.budgetStatus ?? null;
  return dto;
}

export function toInviteDto(
  invite: InviteDoc,
  inviter: { id: string; name: string } | null,
  canManage: boolean,
): InviteDto {
  return {
    id: invite.id,
    email: invite.email,
    role: invite.role,
    invitedBy: inviter,
    createdAt: invite.createdAt.toISOString(),
    expiresAt: invite.expiresAt.toISOString(),
    canManage,
  };
}
