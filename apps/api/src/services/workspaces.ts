import {
  INDIA_ONLY_MESSAGE,
  WORKSPACE_ROLES,
  canInWorkspace,
  canRemoveWorkspaceMember,
  normalizeIndianMobile,
  type CreateProjectInput,
  type CreateWorkspaceInput,
  type ProjectDto,
  type ProjectRole,
  type TransferOwnershipInput,
  type UpdateWorkspaceInput,
  type UpdateWorkspaceMemberInput,
  type WorkspaceMemberDto,
  type WorkspaceSummaryDto,
} from '@teevrakarya/shared';
import { isObjectIdOrHexString, type ClientSession, type Types } from 'mongoose';
import { withTransaction } from '../db/connect';
import { badRequest, forbidden, notFound } from '../lib/errors';
import { Project, ProjectMembership } from '../models/project.model';
import { User, type UserDoc } from '../models/user.model';
import { Workspace, WorkspaceMembership, type WorkspaceDoc } from '../models/workspace.model';
import { toProjectDto, toWorkspaceSummary } from '../serializers';
import type { Realtime } from '../realtime/types';
import { assertWorkspaceCan, getWorkspaceAccess } from './access';
import { recordAudit } from './audit';
import type { RequestMeta } from './types';

/** Creates a workspace with its owner. Used at sign-up and when someone adds another workspace. */
export async function createWorkspaceRecords(input: {
  name: string;
  ownerId: Types.ObjectId;
  meta: RequestMeta;
  session?: ClientSession;
}): Promise<WorkspaceDoc> {
  const workspace = new Workspace({ name: input.name, ownerId: input.ownerId });
  await workspace.save({ session: input.session });
  await new WorkspaceMembership({
    workspaceId: workspace._id,
    userId: input.ownerId,
    role: 'owner',
  }).save({
    session: input.session,
  });
  await recordAudit(
    {
      actorId: input.ownerId,
      action: 'workspace.created',
      targetType: 'workspace',
      targetId: workspace._id,
      workspaceId: workspace._id,
      after: { name: workspace.name },
      meta: input.meta,
    },
    input.session,
  );
  return workspace;
}

const FOREIGN_NUMBER = /^\+(?!91)/;

export function createWorkspaceService({ realtime }: { realtime: Realtime }) {
  async function projectIdsOf(workspaceId: Types.ObjectId): Promise<string[]> {
    const projects = await Project.find({ workspaceId }).select('_id');
    return projects.map((project) => project.id);
  }

  /** Access to the workspace's projects ended: drop live connections from all of them. */
  async function revokeAll(workspaceId: Types.ObjectId, userId: string) {
    for (const projectId of await projectIdsOf(workspaceId)) {
      realtime.revokeProject(userId, projectId);
      realtime.toProject(projectId, 'all', 'members.changed', { projectId });
    }
  }

  async function findMembership(workspaceId: Types.ObjectId, userId: string) {
    if (!isObjectIdOrHexString(userId)) throw notFound('Member not found.');
    const membership = await WorkspaceMembership.findOne({ workspaceId, userId });
    if (!membership) throw notFound('Member not found.');
    return membership;
  }

  return {
    async listMine(userId: string): Promise<WorkspaceSummaryDto[]> {
      const memberships = await WorkspaceMembership.find({ userId });
      const workspaces = await Workspace.find({
        _id: { $in: memberships.map((m) => m.workspaceId) },
      });
      const roleById = new Map(memberships.map((m) => [m.workspaceId.toString(), m.role]));
      return workspaces
        .flatMap((workspace) => {
          const role = roleById.get(workspace.id);
          return role ? [toWorkspaceSummary(workspace, role)] : [];
        })
        .sort((a, b) => a.name.localeCompare(b.name));
    },

    /** A new workspace makes you an agency, so the India rules apply to you from now on. */
    async create(
      user: UserDoc,
      input: CreateWorkspaceInput,
      meta: RequestMeta,
    ): Promise<WorkspaceSummaryDto> {
      let phoneE164 = user.phoneE164;
      if (user.accountType !== 'agency') {
        const normalized = input.phone ? normalizeIndianMobile(input.phone) : null;
        if (!normalized) {
          const message =
            input.phone && FOREIGN_NUMBER.test(input.phone.replace(/[\s().-]/g, ''))
              ? INDIA_ONLY_MESSAGE
              : 'Enter your Indian mobile number to create a workspace.';
          throw badRequest('INDIA_ONLY', message, { fieldErrors: { phone: message } });
        }
        phoneE164 = normalized;
      }

      const workspace = await withTransaction(async (session) => {
        if (user.accountType !== 'agency') {
          const before = { accountType: user.accountType, country: user.country };
          user.accountType = 'agency';
          user.country = 'IN';
          user.phoneE164 = phoneE164;
          await user.save({ session });
          await recordAudit(
            {
              actorId: user._id,
              action: 'user.became_agency',
              targetType: 'user',
              targetId: user._id,
              before,
              after: { accountType: 'agency', country: 'IN' },
              meta,
            },
            session,
          );
        }
        return createWorkspaceRecords({ name: input.name, ownerId: user._id, meta, session });
      });
      return toWorkspaceSummary(workspace, 'owner');
    },

    async get(userId: string, workspaceId: string): Promise<WorkspaceSummaryDto> {
      const access = await getWorkspaceAccess(userId, workspaceId);
      return toWorkspaceSummary(access.workspace, access.role);
    },

    async update(
      userId: string,
      workspaceId: string,
      input: UpdateWorkspaceInput,
      meta: RequestMeta,
    ): Promise<WorkspaceSummaryDto> {
      const access = await getWorkspaceAccess(userId, workspaceId);
      assertWorkspaceCan(
        access,
        'workspace.update',
        'Only owners and admins can rename the workspace.',
      );
      const before = { name: access.workspace.name };
      access.workspace.name = input.name;
      await access.workspace.save();
      await recordAudit({
        actorId: userId,
        action: 'workspace.updated',
        targetType: 'workspace',
        targetId: access.workspace._id,
        workspaceId: access.workspace._id,
        before,
        after: { name: input.name },
        meta,
      });
      return toWorkspaceSummary(access.workspace, access.role);
    },

    async listMembers(userId: string, workspaceId: string): Promise<WorkspaceMemberDto[]> {
      const access = await getWorkspaceAccess(userId, workspaceId);
      const memberships = await WorkspaceMembership.find({ workspaceId: access.workspace._id });
      const users = await User.find({
        _id: { $in: memberships.map((m) => m.userId) },
        deletedAt: null,
      });
      const userById = new Map(users.map((user) => [user.id, user]));
      return memberships
        .flatMap((membership) => {
          const user = userById.get(membership.userId.toString());
          if (!user) return [];
          return [
            {
              userId: user.id,
              name: user.name,
              email: user.email,
              role: membership.role,
              joinedAt: membership.createdAt.toISOString(),
              isYou: user.id === userId,
            },
          ];
        })
        .sort(
          (a, b) =>
            WORKSPACE_ROLES.indexOf(a.role) - WORKSPACE_ROLES.indexOf(b.role) ||
            a.name.localeCompare(b.name),
        );
    },

    async changeRole(
      actorId: string,
      workspaceId: string,
      targetUserId: string,
      input: UpdateWorkspaceMemberInput,
      meta: RequestMeta,
    ): Promise<void> {
      const access = await getWorkspaceAccess(actorId, workspaceId);
      assertWorkspaceCan(
        access,
        'workspace.changeRoles',
        'Only the owner can change workspace roles.',
      );
      if (targetUserId === actorId) throw forbidden("You can't change your own role.");
      const target = await findMembership(access.workspace._id, targetUserId);
      if (target.role === 'owner') throw forbidden('Use "Transfer ownership" to change the owner.');
      if (target.role === input.role) return;
      const before = { role: target.role };
      target.role = input.role;
      await target.save();
      await recordAudit({
        actorId,
        action: 'workspace.member_role_changed',
        targetType: 'user',
        targetId: target.userId,
        workspaceId: access.workspace._id,
        before,
        after: { role: input.role },
        meta,
      });
      // Admins manage every project; members only their own. Rejoin live rooms with the new role.
      for (const projectId of await projectIdsOf(access.workspace._id)) {
        realtime.refreshProject(target.userId.toString(), projectId);
      }
    },

    async transferOwnership(
      actorId: string,
      workspaceId: string,
      input: TransferOwnershipInput,
      meta: RequestMeta,
    ): Promise<void> {
      const access = await getWorkspaceAccess(actorId, workspaceId);
      assertWorkspaceCan(
        access,
        'workspace.transferOwnership',
        'Only the owner can transfer ownership.',
      );
      if (input.userId === actorId)
        throw badRequest('VALIDATION_ERROR', 'You already own this workspace.');
      const target = await findMembership(access.workspace._id, input.userId);

      await withTransaction(async (session) => {
        target.role = 'owner';
        await target.save({ session });
        access.membership.role = 'admin';
        await access.membership.save({ session });
        access.workspace.ownerId = target.userId;
        await access.workspace.save({ session });
        await recordAudit(
          {
            actorId,
            action: 'workspace.ownership_transferred',
            targetType: 'workspace',
            targetId: access.workspace._id,
            workspaceId: access.workspace._id,
            before: { ownerId: actorId },
            after: { ownerId: target.userId.toString() },
            meta,
          },
          session,
        );
      });
    },

    /** Removing someone from the workspace also ends their access to every project in it. */
    async removeMember(
      actorId: string,
      workspaceId: string,
      targetUserId: string,
      meta: RequestMeta,
    ): Promise<void> {
      const access = await getWorkspaceAccess(actorId, workspaceId);
      assertWorkspaceCan(access, 'workspace.removeMembers');
      if (targetUserId === actorId)
        throw badRequest('VALIDATION_ERROR', 'Use "Leave workspace" to remove yourself.');
      const target = await findMembership(access.workspace._id, targetUserId);
      if (!canRemoveWorkspaceMember(access.role, target.role)) {
        throw forbidden(
          target.role === 'owner'
            ? "The owner can't be removed."
            : 'Only the owner can remove admins.',
        );
      }
      await withTransaction(async (session) => {
        await WorkspaceMembership.deleteOne({ _id: target._id }, { session });
        const removed = await ProjectMembership.deleteMany(
          { workspaceId: access.workspace._id, userId: target.userId },
          { session },
        );
        await recordAudit(
          {
            actorId,
            action: 'workspace.member_removed',
            targetType: 'user',
            targetId: target.userId,
            workspaceId: access.workspace._id,
            before: { role: target.role },
            after: { projectRolesRemoved: removed.deletedCount },
            meta,
          },
          session,
        );
      });
      await revokeAll(access.workspace._id, target.userId.toString());
    },

    async leave(userId: string, workspaceId: string, meta: RequestMeta): Promise<void> {
      const access = await getWorkspaceAccess(userId, workspaceId);
      if (access.role === 'owner')
        throw forbidden('Transfer ownership before leaving the workspace.');
      await withTransaction(async (session) => {
        await WorkspaceMembership.deleteOne({ _id: access.membership._id }, { session });
        await ProjectMembership.deleteMany(
          { workspaceId: access.workspace._id, userId },
          { session },
        );
        await recordAudit(
          {
            actorId: userId,
            action: 'workspace.member_left',
            targetType: 'user',
            targetId: userId,
            workspaceId: access.workspace._id,
            before: { role: access.role },
            meta,
          },
          session,
        );
      });
      await revokeAll(access.workspace._id, userId);
    },

    /** Owners and admins see every project; members see only projects they belong to. */
    async listProjects(userId: string, workspaceId: string): Promise<ProjectDto[]> {
      const access = await getWorkspaceAccess(userId, workspaceId);
      const workspace = { id: access.workspace.id, name: access.workspace.name };
      if (canInWorkspace(access.role, 'workspace.viewAllProjects')) {
        const projects = await Project.find({
          workspaceId: access.workspace._id,
          archivedAt: null,
        }).sort({
          createdAt: -1,
        });
        return projects.map((project) =>
          toProjectDto({ project, workspace, role: 'project_manager', source: 'workspace_admin' }),
        );
      }
      const memberships = await ProjectMembership.find({
        workspaceId: access.workspace._id,
        userId,
      });
      const roleByProject = new Map<string, ProjectRole>(
        memberships.map((m) => [m.projectId.toString(), m.role]),
      );
      const projects = await Project.find({
        _id: { $in: memberships.map((m) => m.projectId) },
        archivedAt: null,
      }).sort({ createdAt: -1 });
      return projects.flatMap((project) => {
        const role = roleByProject.get(project.id);
        return role ? [toProjectDto({ project, workspace, role, source: 'member' })] : [];
      });
    },

    /** The creator is added as the project's manager. */
    async createProject(
      user: UserDoc,
      workspaceId: string,
      input: CreateProjectInput,
      meta: RequestMeta,
    ): Promise<ProjectDto> {
      const access = await getWorkspaceAccess(user.id, workspaceId);
      assertWorkspaceCan(
        access,
        'workspace.createProject',
        'Only workspace owners and admins can create projects.',
      );
      const project = await withTransaction(async (session) => {
        const created = new Project({
          workspaceId: access.workspace._id,
          name: input.name,
          description: input.description ?? '',
          createdBy: user._id,
        });
        await created.save({ session });
        await new ProjectMembership({
          projectId: created._id,
          workspaceId: access.workspace._id,
          userId: user._id,
          role: 'project_manager',
          addedBy: user._id,
        }).save({ session });
        await recordAudit(
          {
            actorId: user._id,
            action: 'project.created',
            targetType: 'project',
            targetId: created._id,
            projectId: created._id,
            workspaceId: access.workspace._id,
            after: { name: created.name, description: created.description },
            meta,
          },
          session,
        );
        return created;
      });
      return toProjectDto({
        project,
        workspace: { id: access.workspace.id, name: access.workspace.name },
        role: 'project_manager',
        source: 'workspace_admin',
      });
    },
  };
}

export type WorkspaceService = ReturnType<typeof createWorkspaceService>;
