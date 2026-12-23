import {
  can,
  canInWorkspace,
  effectiveProjectRole,
  type ProjectPermission,
  type ProjectRole,
  type WorkspacePermission,
  type WorkspaceRole,
} from '@teevrakarya/shared';
import { isObjectIdOrHexString } from 'mongoose';
import { forbidden, notFound } from '../lib/errors';
import {
  Project,
  ProjectMembership,
  type ProjectDoc,
  type ProjectMembershipDoc,
} from '../models/project.model';
import {
  Workspace,
  WorkspaceMembership,
  type WorkspaceDoc,
  type WorkspaceMembershipDoc,
} from '../models/workspace.model';

export interface ProjectAccess {
  project: ProjectDoc;
  workspace: WorkspaceDoc;
  /** The role used for every permission check in this project. */
  role: ProjectRole;
  source: 'member' | 'workspace_admin';
  membership: ProjectMembershipDoc | null;
  workspaceMembership: WorkspaceMembershipDoc | null;
}

const PROJECT_NOT_FOUND = 'Project not found.';

/**
 * Loads a project only if the user may see it. Anyone else gets 404, never 403,
 * so people cannot discover projects they are not part of.
 */
export async function getProjectAccess(userId: string, projectId: string): Promise<ProjectAccess> {
  if (!isObjectIdOrHexString(projectId)) throw notFound(PROJECT_NOT_FOUND);
  const project = await Project.findOne({ _id: projectId, archivedAt: null });
  if (!project) throw notFound(PROJECT_NOT_FOUND);

  const [workspace, membership, workspaceMembership] = await Promise.all([
    Workspace.findById(project.workspaceId),
    ProjectMembership.findOne({ projectId: project._id, userId }),
    WorkspaceMembership.findOne({ workspaceId: project.workspaceId, userId }),
  ]);

  const role = effectiveProjectRole({
    workspaceRole: workspaceMembership?.role ?? null,
    projectRole: membership?.role ?? null,
  });
  if (!workspace || !role) throw notFound(PROJECT_NOT_FOUND);

  const isWorkspaceAdmin =
    workspaceMembership?.role === 'owner' || workspaceMembership?.role === 'admin';
  return {
    project,
    workspace,
    role,
    source: isWorkspaceAdmin ? 'workspace_admin' : 'member',
    membership,
    workspaceMembership,
  };
}

export function assertCan(
  access: { role: ProjectRole },
  permission: ProjectPermission,
  message?: string,
): void {
  if (!can(access.role, permission)) throw forbidden(message);
}

export interface WorkspaceAccess {
  workspace: WorkspaceDoc;
  membership: WorkspaceMembershipDoc;
  role: WorkspaceRole;
}

/** Same rule for workspaces: non-members get 404. Clients are never workspace members. */
export async function getWorkspaceAccess(
  userId: string,
  workspaceId: string,
): Promise<WorkspaceAccess> {
  if (!isObjectIdOrHexString(workspaceId)) throw notFound('Workspace not found.');
  const [membership, workspace] = await Promise.all([
    WorkspaceMembership.findOne({ workspaceId, userId }),
    Workspace.findById(workspaceId),
  ]);
  if (!membership || !workspace) throw notFound('Workspace not found.');
  return { workspace, membership, role: membership.role };
}

export function assertWorkspaceCan(
  access: { role: WorkspaceRole },
  permission: WorkspacePermission,
  message?: string,
): void {
  if (!canInWorkspace(access.role, permission)) throw forbidden(message);
}
