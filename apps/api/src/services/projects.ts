import {
  PROJECT_ROLES,
  can,
  canManageMemberRole,
  isTeamRole,
  type ProjectDto,
  type ProjectMemberDto,
  type ProjectRole,
  type UpdateProjectInput,
  type UpdateProjectMemberInput,
} from '@teevrakarya/shared';
import { isObjectIdOrHexString } from 'mongoose';
import { withTransaction } from '../db/connect';
import { forbidden, notFound } from '../lib/errors';
import { Project, ProjectMembership } from '../models/project.model';
import { User } from '../models/user.model';
import { Workspace, WorkspaceMembership } from '../models/workspace.model';
import { toProjectDto } from '../serializers';
import { assertCan, getProjectAccess, type ProjectAccess } from './access';
import type { Realtime } from '../realtime/types';
import { recordAudit } from './audit';
import type { RequestMeta } from './types';

function dtoFor(access: ProjectAccess): ProjectDto {
  return toProjectDto({
    project: access.project,
    workspace: { id: access.workspace.id, name: access.workspace.name },
    role: access.role,
    source: access.source,
  });
}

export function createProjectService({ realtime }: { realtime: Realtime }) {
  const membersChanged = (access: ProjectAccess) =>
    realtime.toProject(access.project.id, 'all', 'members.changed', {
      projectId: access.project.id,
    });

  async function findMembership(access: ProjectAccess, userId: string) {
    if (!isObjectIdOrHexString(userId)) throw notFound('Member not found.');
    const membership = await ProjectMembership.findOne({ projectId: access.project._id, userId });
    if (!membership) throw notFound('Member not found.');
    return membership;
  }

  return {
    /** Every project the user can open, across all workspaces (including client projects). */
    async listMine(userId: string): Promise<ProjectDto[]> {
      const [workspaceMemberships, projectMemberships] = await Promise.all([
        WorkspaceMembership.find({ userId }),
        ProjectMembership.find({ userId }),
      ]);
      const adminWorkspaces = new Set(
        workspaceMemberships
          .filter((m) => m.role !== 'member')
          .map((m) => m.workspaceId.toString()),
      );
      const roleByProject = new Map<string, ProjectRole>(
        projectMemberships.map((m) => [m.projectId.toString(), m.role]),
      );

      const projects = await Project.find({
        archivedAt: null,
        $or: [
          { workspaceId: { $in: [...adminWorkspaces] } },
          { _id: { $in: projectMemberships.map((m) => m.projectId) } },
        ],
      }).sort({ createdAt: -1 });
      const workspaces = await Workspace.find({ _id: { $in: projects.map((p) => p.workspaceId) } });
      const workspaceById = new Map(workspaces.map((w) => [w.id, { id: w.id, name: w.name }]));

      return projects.flatMap((project) => {
        const workspace = workspaceById.get(project.workspaceId.toString());
        const isAdmin = adminWorkspaces.has(project.workspaceId.toString());
        const role = isAdmin ? 'project_manager' : roleByProject.get(project.id);
        if (!workspace || !role) return [];
        return [
          toProjectDto({
            project,
            workspace,
            role,
            source: isAdmin ? 'workspace_admin' : 'member',
          }),
        ];
      });
    },

    async get(userId: string, projectId: string): Promise<ProjectDto> {
      return dtoFor(await getProjectAccess(userId, projectId));
    },

    async update(
      userId: string,
      projectId: string,
      input: UpdateProjectInput,
      meta: RequestMeta,
    ): Promise<ProjectDto> {
      const access = await getProjectAccess(userId, projectId);
      const { project } = access;
      if (input.name !== undefined || input.description !== undefined) {
        assertCan(access, 'project.update', 'Only project managers can edit project details.');
      }
      if (input.budgetStatus !== undefined) {
        assertCan(access, 'commercial.edit', 'Only project managers can change the budget status.');
      }

      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      if (input.name !== undefined && input.name !== project.name) {
        before.name = project.name;
        after.name = input.name;
        project.name = input.name;
      }
      if (input.description !== undefined && input.description !== project.description) {
        before.description = project.description;
        after.description = input.description;
        project.description = input.description;
      }
      if (input.budgetStatus !== undefined && input.budgetStatus !== project.budgetStatus) {
        before.budgetStatus = project.budgetStatus;
        after.budgetStatus = input.budgetStatus;
        project.budgetStatus = input.budgetStatus;
      }
      if (Object.keys(after).length > 0) {
        await project.save();
        await recordAudit({
          actorId: userId,
          action: 'project.updated',
          actorRole: access.role,
          targetType: 'project',
          targetId: project._id,
          projectId: project._id,
          workspaceId: project.workspaceId,
          before,
          after,
          meta,
        });
      }
      realtime.toProject(access.project.id, 'all', 'project.changed', {
        projectId: access.project.id,
      });
      return dtoFor(access);
    },

    /**
     * Explicit members plus the workspace owners/admins who manage every project.
     * Emails are only included for team roles; clients see names and roles.
     */
    async listMembers(userId: string, projectId: string): Promise<ProjectMemberDto[]> {
      const access = await getProjectAccess(userId, projectId);
      const [memberships, admins] = await Promise.all([
        ProjectMembership.find({ projectId: access.project._id }),
        WorkspaceMembership.find({
          workspaceId: access.project.workspaceId,
          role: { $in: ['owner', 'admin'] },
        }),
      ]);
      const users = await User.find({
        _id: { $in: [...memberships.map((m) => m.userId), ...admins.map((a) => a.userId)] },
        deletedAt: null,
      });
      const userById = new Map(users.map((user) => [user.id, user]));
      const showContact = can(access.role, 'members.viewContact');
      const rows = new Map<string, ProjectMemberDto>();

      for (const admin of admins) {
        const user = userById.get(admin.userId.toString());
        if (!user) continue;
        rows.set(user.id, {
          userId: user.id,
          name: user.name,
          ...(showContact ? { email: user.email } : {}),
          role: 'project_manager',
          source: 'workspace_admin',
          joinedAt: admin.createdAt.toISOString(),
          isYou: user.id === userId,
          canManage: false,
        });
      }
      for (const membership of memberships) {
        const user = userById.get(membership.userId.toString());
        if (!user || rows.has(user.id)) continue;
        rows.set(user.id, {
          userId: user.id,
          name: user.name,
          ...(showContact ? { email: user.email } : {}),
          role: membership.role,
          source: 'member',
          joinedAt: membership.createdAt.toISOString(),
          isYou: user.id === userId,
          canManage: user.id !== userId && canManageMemberRole(access.role, membership.role),
          // Repository limits are team information: only team viewers get them.
          ...(showContact && membership.role === 'developer'
            ? { repoIds: membership.repoIds.map(String) }
            : {}),
        });
      }

      return [...rows.values()].sort(
        (a, b) =>
          PROJECT_ROLES.indexOf(a.role) - PROJECT_ROLES.indexOf(b.role) ||
          a.name.localeCompare(b.name),
      );
    },

    async changeMemberRole(
      actorId: string,
      projectId: string,
      targetUserId: string,
      input: UpdateProjectMemberInput,
      meta: RequestMeta,
    ): Promise<void> {
      const access = await getProjectAccess(actorId, projectId);
      if (targetUserId === actorId) throw forbidden("You can't change your own role.");
      const membership = await findMembership(access, targetUserId);
      if (
        !canManageMemberRole(access.role, membership.role) ||
        !canManageMemberRole(access.role, input.role)
      ) {
        throw forbidden("Your role can't make that change.");
      }
      if (membership.role === input.role) return;

      const before = { role: membership.role };
      await withTransaction(async (session) => {
        membership.role = input.role;
        await membership.save({ session });
        if (isTeamRole(input.role)) {
          await WorkspaceMembership.updateOne(
            { workspaceId: access.project.workspaceId, userId: membership.userId },
            { $setOnInsert: { role: 'member' } },
            { upsert: true, session },
          );
        }
        await recordAudit(
          {
            actorId,
            action: 'project.member_role_changed',
            actorRole: access.role,
            targetType: 'user',
            targetId: membership.userId,
            projectId: access.project._id,
            workspaceId: access.project.workspaceId,
            before,
            after: { role: input.role },
            meta,
          },
          session,
        );
      });
      // Their live connection rejoins with the new role (team room or not).
      realtime.refreshProject(membership.userId.toString(), access.project.id);
      membersChanged(access);
    },

    /** Anyone may leave; removing someone else needs invite rights over their role. */
    async removeMember(
      actorId: string,
      projectId: string,
      targetUserId: string,
      meta: RequestMeta,
    ): Promise<void> {
      const access = await getProjectAccess(actorId, projectId);
      const membership = await findMembership(access, targetUserId);
      const leaving = targetUserId === actorId;
      if (!leaving && !canManageMemberRole(access.role, membership.role)) {
        throw forbidden("Your role can't remove this member.");
      }
      await ProjectMembership.deleteOne({ _id: membership._id });
      await recordAudit({
        actorId,
        action: leaving ? 'project.member_left' : 'project.member_removed',
        actorRole: access.role,
        targetType: 'user',
        targetId: membership.userId,
        projectId: access.project._id,
        workspaceId: access.project.workspaceId,
        before: { role: membership.role },
        meta,
      });
      // Access ends now, including live updates.
      realtime.revokeProject(membership.userId.toString(), access.project.id);
      membersChanged(access);
    },
  };
}

export type ProjectService = ReturnType<typeof createProjectService>;
