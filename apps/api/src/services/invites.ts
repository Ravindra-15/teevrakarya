import {
  INVITABLE_ROLES,
  INVITE_TTL_DAYS,
  canInviteRole,
  isTeamRole,
  maskEmail,
  tokenSchema,
  type AcceptInviteResponse,
  type CreateInviteInput,
  type InviteDto,
  type InvitePreviewDto,
} from '@teevrakarya/shared';
import { isObjectIdOrHexString, type ClientSession } from 'mongoose';
import { withTransaction } from '../db/connect';
import { DAY_MS, generateToken, sha256 } from '../lib/crypto';
import { AppError, conflict, forbidden, gone, notFound } from '../lib/errors';
import { Invite, type InviteDoc } from '../models/invite.model';
import { Project, ProjectMembership } from '../models/project.model';
import { User, type UserDoc } from '../models/user.model';
import { Workspace, WorkspaceMembership } from '../models/workspace.model';
import { toInviteDto } from '../serializers';
import { getProjectAccess, type ProjectAccess } from './access';
import { logSecurityEvent, recordAudit } from './audit';
import type { Realtime } from '../realtime/types';
import type { Notifier } from './notifier';
import type { RequestMeta } from './types';

const invalidInvite = () => new AppError(404, 'INVITE_INVALID', 'This invite link is not valid.');

/** Finds an invite that can still be used, or explains why it cannot. */
export async function findPendingInvite(token: string): Promise<InviteDoc> {
  const parsed = tokenSchema.safeParse(token);
  if (!parsed.success) throw invalidInvite();
  const invite = await Invite.findOne({ tokenHash: sha256(parsed.data) });
  if (!invite) throw invalidInvite();
  if (invite.revokedAt)
    throw gone('INVITE_REVOKED', 'This invite was cancelled. Ask for a new one.');
  if (invite.usedAt) throw gone('INVITE_USED', 'This invite has already been used.');
  if (invite.expiresAt <= new Date())
    throw gone('INVITE_EXPIRED', 'This invite has expired. Ask for a new one.');
  return invite;
}

/**
 * Turns an invite into a project membership, inside the caller's transaction.
 * Team members also join the workspace as members; clients stay linked to their project only.
 */
export async function acceptInviteForUser(
  invite: InviteDoc,
  user: UserDoc,
  meta: RequestMeta,
  session: ClientSession,
): Promise<string> {
  const now = new Date();
  const claimed = await Invite.findOneAndUpdate(
    { _id: invite._id, usedAt: null, revokedAt: null, expiresAt: { $gt: now } },
    { $set: { usedAt: now, usedBy: user._id } },
    { returnDocument: 'after', session },
  );
  if (!claimed) throw gone('INVITE_USED', 'This invite has already been used.');

  const project = await Project.findOne({ _id: invite.projectId, archivedAt: null }).session(
    session,
  );
  if (!project) throw invalidInvite();

  const existing = await ProjectMembership.findOne({
    projectId: project._id,
    userId: user._id,
  }).session(session);
  if (!existing) {
    await new ProjectMembership({
      projectId: project._id,
      workspaceId: project.workspaceId,
      userId: user._id,
      role: invite.role,
      addedBy: invite.invitedBy,
    }).save({ session });
  }

  if (isTeamRole(invite.role)) {
    await WorkspaceMembership.updateOne(
      { workspaceId: project.workspaceId, userId: user._id },
      { $setOnInsert: { role: 'member' } },
      { upsert: true, session },
    );
  }

  await recordAudit(
    {
      actorId: user._id,
      action: 'invite.accepted',
      actorRole: invite.role,
      targetType: 'invite',
      targetId: invite._id,
      projectId: project._id,
      workspaceId: project.workspaceId,
      after: { role: existing?.role ?? invite.role, alreadyMember: Boolean(existing) },
      meta,
    },
    session,
  );
  return project.id;
}

export function createInviteService({
  notifier,
  realtime,
}: {
  notifier: Notifier;
  realtime: Realtime;
}) {
  /** Invites for team roles concern the team only; client invites are visible to the client owner too. */
  function inviteChanged(access: ProjectAccess, role: InviteDoc['role']) {
    realtime.toProject(access.project.id, isTeamRole(role) ? 'team' : 'all', 'members.changed', {
      projectId: access.project.id,
    });
  }

  async function loadInviteInProject(access: ProjectAccess, inviteId: string): Promise<InviteDoc> {
    if (!isObjectIdOrHexString(inviteId)) throw notFound('Invite not found.');
    const invite = await Invite.findOne({
      _id: inviteId,
      projectId: access.project._id,
      usedAt: null,
      revokedAt: null,
    });
    if (!invite) throw notFound('Invite not found.');
    return invite;
  }

  async function issue(
    access: ProjectAccess,
    inviter: UserDoc,
    email: string,
    role: InviteDoc['role'],
  ): Promise<InviteDoc> {
    const now = new Date();
    // One live invite per person per project: a new one replaces any older link.
    await Invite.updateMany(
      { projectId: access.project._id, email, usedAt: null, revokedAt: null },
      { $set: { revokedAt: now } },
    );
    const token = generateToken();
    const invite = await Invite.create({
      workspaceId: access.workspace._id,
      projectId: access.project._id,
      email,
      role,
      tokenHash: sha256(token),
      invitedBy: inviter._id,
      expiresAt: new Date(now.getTime() + INVITE_TTL_DAYS * DAY_MS),
    });
    await notifier.invite({
      to: email,
      token,
      role,
      inviterName: inviter.name,
      projectName: access.project.name,
      workspaceName: access.workspace.name,
      expiresAt: invite.expiresAt,
    });
    return invite;
  }

  return {
    findPending: findPendingInvite,

    async create(
      actor: UserDoc,
      projectId: string,
      input: CreateInviteInput,
      meta: RequestMeta,
    ): Promise<InviteDto> {
      const access = await getProjectAccess(actor.id, projectId);
      if (!canInviteRole(access.role, input.role)) {
        throw forbidden("Your role can't invite people with that role.");
      }

      const existingUser = await User.findOne({ email: input.email, deletedAt: null });
      if (existingUser) {
        const [member, workspaceRole] = await Promise.all([
          ProjectMembership.exists({ projectId: access.project._id, userId: existingUser._id }),
          WorkspaceMembership.findOne({
            workspaceId: access.workspace._id,
            userId: existingUser._id,
          }),
        ]);
        if (member || workspaceRole?.role === 'owner' || workspaceRole?.role === 'admin') {
          throw conflict('ALREADY_MEMBER', 'This person already has access to the project.', {
            fieldErrors: { email: 'This person already has access to the project.' },
          });
        }
      }

      const invite = await issue(access, actor, input.email, input.role);
      await recordAudit({
        actorId: actor._id,
        action: 'invite.created',
        actorRole: access.role,
        targetType: 'invite',
        targetId: invite._id,
        projectId: access.project._id,
        workspaceId: access.workspace._id,
        after: { email: invite.email, role: invite.role },
        meta,
      });
      inviteChanged(access, invite.role);
      return toInviteDto(invite, { id: actor.id, name: actor.name }, true);
    },

    /** Pending invites, limited to the roles the viewer is allowed to invite. */
    async list(userId: string, projectId: string): Promise<InviteDto[]> {
      const access = await getProjectAccess(userId, projectId);
      const manageable = INVITABLE_ROLES[access.role];
      if (manageable.length === 0) throw forbidden("Your role can't manage invites.");
      const invites = await Invite.find({
        projectId: access.project._id,
        usedAt: null,
        revokedAt: null,
        expiresAt: { $gt: new Date() },
        role: { $in: manageable },
      }).sort({ createdAt: -1 });
      const inviters = await User.find({ _id: { $in: invites.map((invite) => invite.invitedBy) } });
      const nameById = new Map(inviters.map((user) => [user.id, user]));
      return invites.map((invite) => {
        const inviter = nameById.get(invite.invitedBy.toString());
        return toInviteDto(
          invite,
          inviter && !inviter.deletedAt ? { id: inviter.id, name: inviter.name } : null,
          true,
        );
      });
    },

    async resend(
      actor: UserDoc,
      projectId: string,
      inviteId: string,
      meta: RequestMeta,
    ): Promise<InviteDto> {
      const access = await getProjectAccess(actor.id, projectId);
      const old = await loadInviteInProject(access, inviteId);
      if (!canInviteRole(access.role, old.role))
        throw forbidden("Your role can't manage this invite.");
      const invite = await issue(access, actor, old.email, old.role);
      await recordAudit({
        actorId: actor._id,
        action: 'invite.resent',
        actorRole: access.role,
        targetType: 'invite',
        targetId: invite._id,
        projectId: access.project._id,
        workspaceId: access.workspace._id,
        after: { email: invite.email, role: invite.role, replaces: old.id },
        meta,
      });
      inviteChanged(access, invite.role);
      return toInviteDto(invite, { id: actor.id, name: actor.name }, true);
    },

    async revoke(
      actorId: string,
      projectId: string,
      inviteId: string,
      meta: RequestMeta,
    ): Promise<void> {
      const access = await getProjectAccess(actorId, projectId);
      const invite = await loadInviteInProject(access, inviteId);
      if (!canInviteRole(access.role, invite.role))
        throw forbidden("Your role can't manage this invite.");
      invite.revokedAt = new Date();
      await invite.save();
      await recordAudit({
        actorId,
        action: 'invite.revoked',
        actorRole: access.role,
        targetType: 'invite',
        targetId: invite._id,
        projectId: access.project._id,
        workspaceId: access.workspace._id,
        before: { email: invite.email, role: invite.role },
        meta,
      });
      inviteChanged(access, invite.role);
    },

    /** What the invite page shows. The email is masked; the token holder learns only what they need. */
    async preview(token: string): Promise<InvitePreviewDto> {
      const invite = await findPendingInvite(token);
      const [project, workspace, inviter, accountExists] = await Promise.all([
        Project.findOne({ _id: invite.projectId, archivedAt: null }),
        Workspace.findById(invite.workspaceId),
        User.findById(invite.invitedBy),
        User.exists({ email: invite.email, deletedAt: null }),
      ]);
      if (!project || !workspace) throw invalidInvite();
      return {
        workspaceName: workspace.name,
        projectName: project.name,
        invitedByName:
          inviter && !inviter.deletedAt ? inviter.name : `Someone at ${workspace.name}`,
        role: invite.role,
        emailMasked: maskEmail(invite.email),
        accountExists: Boolean(accountExists),
        expiresAt: invite.expiresAt.toISOString(),
      };
    },

    /** Accept as a signed-in user. Invites are bound to the email they were sent to. */
    async accept(token: string, user: UserDoc, meta: RequestMeta): Promise<AcceptInviteResponse> {
      const invite = await findPendingInvite(token);
      if (invite.email !== user.email) {
        await logSecurityEvent('invite.email_mismatch', {
          userId: user._id,
          meta,
          details: { inviteId: invite.id },
        });
        throw forbidden(
          `This invite was sent to ${maskEmail(invite.email)}. Sign in with that email to accept it.`,
          'INVITE_EMAIL_MISMATCH',
        );
      }
      const projectId = await withTransaction(async (session) => {
        // The link arrived in their inbox, which proves they own the address.
        if (!user.emailVerifiedAt) {
          user.emailVerifiedAt = new Date();
          await user.save({ session });
        }
        return acceptInviteForUser(invite, user, meta, session);
      });
      realtime.toProject(projectId, 'all', 'members.changed', { projectId });
      return { projectId };
    },
  };
}

export type InviteService = ReturnType<typeof createInviteService>;
