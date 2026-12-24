import type { DeleteAccountInput } from '@teevrakarya/shared';
import { withTransaction } from '../db/connect';
import { badRequest, conflict } from '../lib/errors';
import { verifyPassword } from '../lib/password';
import { EmailToken } from '../models/email-token.model';
import { AiAnswer } from '../models/assistant.model';
import { AuditEvent } from '../models/events.model';
import { Feedback, Upload } from '../models/feedback.model';
import { Invite } from '../models/invite.model';
import { McpCall, McpToken } from '../models/mcp.model';
import { Project, ProjectMembership } from '../models/project.model';
import { Comment } from '../models/request.model';
import { RefreshToken, Session } from '../models/session.model';
import { User, type UserDoc } from '../models/user.model';
import { Workspace, WorkspaceMembership } from '../models/workspace.model';
import { toUserDto } from '../serializers';
import { logSecurityEvent, recordAudit } from './audit';
import type { SessionService } from './sessions';
import type { RequestMeta } from './types';

/** DPDP Act 2023 basics: people can download their data and delete their account. */
export function createPrivacyService({ sessions }: { sessions: SessionService }) {
  return {
    async exportData(user: UserDoc) {
      const [
        workspaceMemberships,
        projectMemberships,
        userSessions,
        invitesSent,
        activity,
        feedback,
        uploads,
        answers,
        comments,
        tokens,
      ] = await Promise.all([
        WorkspaceMembership.find({ userId: user._id }),
        ProjectMembership.find({ userId: user._id }),
        Session.find({ userId: user._id }).sort({ createdAt: -1 }),
        Invite.find({ invitedBy: user._id }).sort({ createdAt: -1 }),
        AuditEvent.find({ actorId: user._id }).sort({ at: -1 }).limit(1000),
        Feedback.find({ authorId: user._id }).sort({ createdAt: -1 }).limit(500),
        Upload.find({ uploadedBy: user._id, deletedAt: null }).select(
          'feedbackId commentId name bytes createdAt',
        ),
        AiAnswer.find({ userId: user._id }).sort({ createdAt: -1 }).limit(500),
        Comment.find({ authorId: user._id, deletedAt: null }).sort({ createdAt: -1 }).limit(1000),
        McpToken.find({ userId: user._id }).sort({ createdAt: -1 }).limit(200),
      ]);
      const workspaces = await Workspace.find({
        _id: {
          $in: [
            ...workspaceMemberships.map((m) => m.workspaceId),
            ...projectMemberships.map((m) => m.workspaceId),
          ],
        },
      });
      const projects = await Project.find({
        _id: {
          $in: [
            ...projectMemberships.map((m) => m.projectId),
            ...invitesSent.map((i) => i.projectId),
            ...feedback.map((f) => f.projectId),
            ...answers.map((a) => a.projectId),
            ...comments.map((c) => c.projectId),
          ],
        },
      });
      const workspaceName = new Map(workspaces.map((w) => [w.id, w.name]));
      const projectName = new Map(projects.map((p) => [p.id, p.name]));

      return {
        notice:
          'All personal data Teevrakarya holds about you, as required by India’s Digital Personal Data Protection Act, 2023.',
        exportedAt: new Date().toISOString(),
        profile: { ...toUserDto(user), lastLoginAt: user.lastLoginAt?.toISOString() ?? null },
        workspaces: workspaceMemberships.map((m) => ({
          workspace: workspaceName.get(m.workspaceId.toString()) ?? 'Unknown',
          role: m.role,
          joinedAt: m.createdAt.toISOString(),
        })),
        projects: projectMemberships.map((m) => ({
          project: projectName.get(m.projectId.toString()) ?? 'Unknown',
          workspace: workspaceName.get(m.workspaceId.toString()) ?? 'Unknown',
          role: m.role,
          joinedAt: m.createdAt.toISOString(),
        })),
        sessions: userSessions.map((s) => ({
          startedAt: s.createdAt.toISOString(),
          lastUsedAt: s.lastUsedAt.toISOString(),
          device: s.userAgent,
          ip: s.ip,
          endedAt: s.revokedAt?.toISOString() ?? null,
        })),
        invitesSent: invitesSent.map((i) => ({
          email: i.email,
          role: i.role,
          project: projectName.get(i.projectId.toString()) ?? 'Unknown',
          sentAt: i.createdAt.toISOString(),
          status: i.usedAt
            ? 'accepted'
            : i.revokedAt
              ? 'cancelled'
              : i.expiresAt <= new Date()
                ? 'expired'
                : 'pending',
        })),
        feedback: feedback.map((f) => ({
          project: projectName.get(f.projectId.toString()) ?? 'Unknown',
          sentAt: f.createdAt.toISOString(),
          notes: f.notes,
          screenshots: uploads
            .filter((u) => u.feedbackId?.equals(f._id))
            .map((u) => ({ name: u.name, bytes: u.bytes, uploadedAt: u.createdAt.toISOString() })),
          drafts: f.drafts.map((d) => ({
            title: d.title,
            status: d.status,
            request: d.requestKey,
          })),
        })),
        comments: comments.map((comment) => ({
          project: projectName.get(comment.projectId.toString()) ?? 'Unknown',
          visibility: comment.visibility,
          body: comment.body,
          writtenAt: comment.createdAt.toISOString(),
          screenshots: uploads
            .filter((u) => u.commentId?.equals(comment._id))
            .map((u) => ({ name: u.name, bytes: u.bytes, uploadedAt: u.createdAt.toISOString() })),
        })),
        // Never the token itself or its hash: only what it was and when it was used.
        personalAccessTokens: tokens.map((token) => ({
          name: token.name,
          scope: token.scope,
          createdAt: token.createdAt.toISOString(),
          expiresAt: token.expiresAt.toISOString(),
          lastUsedAt: token.lastUsedAt?.toISOString() ?? null,
          revokedAt: token.revokedAt?.toISOString() ?? null,
        })),
        assistant: answers.map((answer) => ({
          project: projectName.get(answer.projectId.toString()) ?? 'Unknown',
          kind: answer.kind,
          question: answer.question,
          answer: answer.answer,
          askedAt: answer.createdAt.toISOString(),
        })),
        activity: activity.map((event) => ({
          action: event.action,
          target: event.targetType,
          at: event.at.toISOString(),
        })),
      };
    },

    /**
     * Removes personal data. History stays, shown as "Deleted user", so projects keep making sense.
     * Owners of workspaces with other people must hand over ownership first.
     */
    async deleteAccount(
      user: UserDoc,
      input: DeleteAccountInput,
      meta: RequestMeta,
    ): Promise<void> {
      if (input.confirmEmail !== user.email) {
        throw badRequest('VALIDATION_ERROR', 'Type your email exactly as shown to confirm.', {
          fieldErrors: { confirmEmail: 'This does not match your email.' },
        });
      }
      if (
        user.passwordHash &&
        !(input.password && (await verifyPassword(user.passwordHash, input.password)))
      ) {
        throw badRequest('VALIDATION_ERROR', 'Your password is incorrect.', {
          fieldErrors: { password: 'Your password is incorrect.' },
        });
      }

      const owned = await WorkspaceMembership.find({ userId: user._id, role: 'owner' });
      const blocking: { id: string; name: string }[] = [];
      const solo: string[] = [];
      for (const membership of owned) {
        const others =
          (await WorkspaceMembership.countDocuments({
            workspaceId: membership.workspaceId,
            userId: { $ne: user._id },
          })) +
          (await ProjectMembership.countDocuments({
            workspaceId: membership.workspaceId,
            userId: { $ne: user._id },
          }));
        const workspace = await Workspace.findById(membership.workspaceId);
        if (!workspace) continue;
        if (others > 0) blocking.push({ id: workspace.id, name: workspace.name });
        else solo.push(workspace.id);
      }
      if (blocking.length > 0) {
        throw conflict(
          'TRANSFER_OWNERSHIP_REQUIRED',
          `Hand over ownership of ${blocking.map((w) => w.name).join(', ')} before deleting your account.`,
          { details: { workspaces: blocking } },
        );
      }

      await withTransaction(async (session) => {
        // Workspaces where nobody else is involved go with the account.
        // (Operations inside one transaction must run one after another, never in parallel.)
        if (solo.length > 0) {
          await Project.deleteMany({ workspaceId: { $in: solo } }, { session });
          await ProjectMembership.deleteMany({ workspaceId: { $in: solo } }, { session });
          await Invite.deleteMany({ workspaceId: { $in: solo } }, { session });
          await WorkspaceMembership.deleteMany({ workspaceId: { $in: solo } }, { session });
          await Workspace.deleteMany({ _id: { $in: solo } }, { session });
        }
        await WorkspaceMembership.deleteMany({ userId: user._id }, { session });
        await ProjectMembership.deleteMany({ userId: user._id }, { session });
        await Invite.updateMany(
          { invitedBy: user._id, usedAt: null, revokedAt: null },
          { $set: { revokedAt: new Date() } },
          { session },
        );
        await EmailToken.deleteMany({ userId: user._id }, { session });
        await McpToken.deleteMany({ userId: user._id }, { session });
        await McpCall.deleteMany({ userId: user._id }, { session });
        await RefreshToken.deleteMany({ userId: user._id }, { session });
        await sessions.revokeAll(user.id, 'account_deleted', { session });

        await User.updateOne(
          { _id: user._id },
          {
            $set: {
              name: 'Deleted user',
              email: `deleted-${user.id}@deleted.invalid`,
              passwordHash: null,
              googleId: null,
              phoneE164: null,
              country: null,
              emailVerifiedAt: null,
              deletedAt: new Date(),
            },
          },
          { session },
        );
        await recordAudit(
          {
            actorId: user._id,
            action: 'user.deleted',
            targetType: 'user',
            targetId: user._id,
            after: { workspacesDeleted: solo.length },
            meta,
          },
          session,
        );
      });
      await logSecurityEvent('account.deleted', { userId: user._id, meta });
    },
  };
}

export type PrivacyService = ReturnType<typeof createPrivacyService>;
