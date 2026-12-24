import {
  EMAIL_NOTIFICATION_TYPES,
  canReadComment,
  canViewRequest,
  needsClientConfirmation,
  type MarkNotificationsReadInput,
  type NotificationDto,
  type NotificationList,
  type NotificationType,
  type ProjectRole,
  type RequestStatus,
} from '@teevrakarya/shared';
import type { Types } from 'mongoose';
import { Notification, type NotificationDoc } from '../models/notification.model';
import { Project, ProjectMembership } from '../models/project.model';
import { Comment, type CommentDoc, type RequestDoc } from '../models/request.model';
import { User, type UserDoc } from '../models/user.model';
import { WorkspaceMembership } from '../models/workspace.model';
import type { Realtime } from '../realtime/types';
import type { ProjectAccess } from './access';
import { peopleById } from './requests';
import type { Env } from '../config/env';
import type { AppDeps } from './types';

type Id = Types.ObjectId | string;

const shorten = (text: string, max = 160) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

/**
 * Everyone holding one of these roles in the project (workspace owners and admins count as
 * project managers). Also used by background jobs.
 */
export async function projectRoleHolders(
  project: { _id: Types.ObjectId; workspaceId: Types.ObjectId },
  roles: ProjectRole[],
): Promise<string[]> {
  const members = await ProjectMembership.find({ projectId: project._id, role: { $in: roles } });
  const ids = members.map((m) => m.userId.toString());
  if (roles.includes('project_manager')) {
    const admins = await WorkspaceMembership.find({
      workspaceId: project.workspaceId,
      role: { $in: ['owner', 'admin'] },
    });
    ids.push(...admins.map((a) => a.userId.toString()));
  }
  return [...new Set(ids)];
}

/**
 * In-app notifications that are not about one request (for example "your feedback is ready").
 * Callers decide the recipients; the people must still be active accounts.
 */
export async function notifyInApp(
  realtime: Realtime,
  input: {
    project: { _id: Types.ObjectId; workspaceId: Types.ObjectId };
    userIds: string[];
    type: NotificationType;
    title: string;
    body: string;
    url: string;
    actorId?: Types.ObjectId | null;
  },
): Promise<void> {
  const ids = [...new Set(input.userIds)];
  if (ids.length === 0) return;
  const users = await User.find({ _id: { $in: ids }, deletedAt: null }).select('_id');
  if (users.length === 0) return;
  const docs = await Notification.insertMany(
    users.map((user) => ({
      userId: user._id,
      projectId: input.project._id,
      workspaceId: input.project.workspaceId,
      type: input.type,
      title: input.title,
      body: shorten(input.body),
      requestKey: null,
      url: input.url,
      actorId: input.actorId ?? null,
    })),
  );
  for (const doc of docs) {
    realtime.toUser(doc.userId.toString(), 'notification.created', {
      notificationId: doc.id,
      title: doc.title,
    });
  }
}

/**
 * Who hears about what. Every recipient is checked against their current role, so
 * internal tasks and team-only comments never notify clients. Failures are logged and never
 * break the action that triggered them.
 */
export function createNotificationService({
  env,
  queue,
  logger,
  realtime,
}: Pick<AppDeps, 'queue' | 'logger'> & { env: Pick<Env, 'WEB_URL'>; realtime: Realtime }) {
  /** Current roles of these people in the project (workspace owners/admins count as PMs). */
  async function rolesOf(access: ProjectAccess, userIds: Id[]): Promise<Map<string, ProjectRole>> {
    const ids = [...new Set(userIds.map(String))];
    if (ids.length === 0) return new Map();
    const [memberships, admins] = await Promise.all([
      ProjectMembership.find({ projectId: access.project._id, userId: { $in: ids } }),
      WorkspaceMembership.find({
        workspaceId: access.project.workspaceId,
        userId: { $in: ids },
        role: { $in: ['owner', 'admin'] },
      }),
    ]);
    const roles = new Map<string, ProjectRole>(
      memberships.map((m) => [m.userId.toString(), m.role]),
    );
    for (const admin of admins) roles.set(admin.userId.toString(), 'project_manager');
    return roles;
  }

  const holders = (access: ProjectAccess, roles: ProjectRole[]) =>
    projectRoleHolders(access.project, roles);

  async function deliver(input: {
    access: ProjectAccess;
    request: RequestDoc;
    type: NotificationType;
    title: string;
    body: string;
    /** null when the change came from GitHub (a merged pull request), not a person. */
    actor: UserDoc | null;
    recipients: Id[];
    /** Extra rule for each recipient's role (for example "can read team-only comments"). */
    allow?: (role: ProjectRole) => boolean;
  }): Promise<void> {
    const actorId = input.actor?.id;
    const candidates = [...new Set(input.recipients.map(String))].filter((id) => id !== actorId);
    if (candidates.length === 0) return;
    const roles = await rolesOf(input.access, candidates);
    const allowed = candidates.filter((id) => {
      const role = roles.get(id);
      return (
        role !== undefined &&
        canViewRequest(role, input.request.internal) &&
        (input.allow?.(role) ?? true)
      );
    });
    if (allowed.length === 0) return;

    const users = await User.find({ _id: { $in: allowed }, deletedAt: null });
    const projectId = input.access.project.id;
    const url = `/app/projects/${projectId}/board?request=${encodeURIComponent(input.request.key)}`;
    const docs = await Notification.insertMany(
      users.map((user) => ({
        userId: user._id,
        projectId: input.access.project._id,
        workspaceId: input.access.project.workspaceId,
        type: input.type,
        title: input.title,
        body: shorten(input.body),
        requestKey: input.request.key,
        url,
        actorId: input.actor?._id ?? null,
      })),
    );
    for (const doc of docs) {
      realtime.toUser(doc.userId.toString(), 'notification.created', {
        notificationId: doc.id,
        title: doc.title,
      });
    }
    if (!EMAIL_NOTIFICATION_TYPES.includes(input.type)) return;
    for (const user of users) {
      if (!user.emailNotifications) continue;
      await queue
        .enqueue('email.send', {
          template: 'notification',
          to: user.email,
          data: {
            name: user.name,
            title: input.title,
            body: shorten(input.body),
            projectName: input.access.project.name,
            url: new URL(url, env.WEB_URL).toString(),
          },
        })
        .catch((error: unknown) =>
          logger.error({ err: error }, 'Could not queue notification email'),
        );
    }
  }

  async function safely(work: () => Promise<void>) {
    try {
      await work();
    } catch (error) {
      logger.error({ err: error }, 'Notification failed');
    }
  }

  return {
    /** A client member's request waits for the client owner. */
    requestCreated: (access: ProjectAccess, request: RequestDoc, actor: UserDoc) =>
      safely(async () => {
        if (!needsClientConfirmation(request)) return;
        await deliver({
          access,
          request,
          actor,
          type: 'request.needs_confirmation',
          title: `${request.key} needs your confirmation`,
          body: `${actor.name} sent “${request.title}”. Confirm it so the team can approve it.`,
          recipients: await holders(access, ['client_owner']),
        });
      }),

    requestAssigned: (
      access: ProjectAccess,
      request: RequestDoc,
      actor: UserDoc,
      assigneeIds: Id[],
    ) =>
      safely(() =>
        deliver({
          access,
          request,
          actor,
          type: 'request.assigned',
          title: `You were assigned ${request.key}`,
          body: `“${request.title}” in ${access.project.name}.`,
          recipients: assigneeIds,
        }),
      ),

    requestMoved: (
      access: ProjectAccess,
      request: RequestDoc,
      actor: UserDoc | null,
      from: RequestStatus,
      to: RequestStatus,
    ) =>
      safely(async () => {
        const reopened = (from === 'done' || from === 'client_accepted') && to === 'in_progress';
        if (from === 'requested' && to === 'approved') {
          await deliver({
            access,
            request,
            actor,
            type: 'request.approved',
            title: `${request.key} was approved`,
            body: `“${request.title}” is approved and will be worked on.`,
            recipients: [request.createdBy],
          });
        } else if (to === 'done' && !request.internal) {
          await deliver({
            access,
            request,
            actor,
            type: 'request.done',
            title: `${request.key} is ready for you to check`,
            body: actor
              ? `${actor.name} marked “${request.title}” as done. Accept it or reopen it with a note.`
              : `The code for “${request.title}” was merged, so it is done. Accept it or reopen it with a note.`,
            recipients: [...(await holders(access, ['client_owner'])), request.createdBy],
          });
        } else if (reopened) {
          await deliver({
            access,
            request,
            actor,
            type: 'request.reopened',
            title: `${request.key} was reopened`,
            body: `${actor?.name ?? 'Someone'} reopened “${request.title}”. See the latest comment.`,
            recipients: [...request.assigneeIds, ...(await holders(access, ['project_manager']))],
          });
        } else if (to === 'client_accepted') {
          await deliver({
            access,
            request,
            actor,
            type: 'request.accepted',
            title: `${request.key} was accepted`,
            body: `${actor?.name ?? 'Someone'} accepted “${request.title}”.`,
            recipients: [...request.assigneeIds, ...(await holders(access, ['project_manager']))],
          });
        }
      }),

    /** Notify people involved in the request, but only those allowed to read this comment. */
    /** People mentioned get their own notice instead (`exclude`), never two. */
    commentAdded: (
      access: ProjectAccess,
      request: RequestDoc,
      comment: CommentDoc,
      actor: UserDoc,
      exclude: string[] = [],
    ) =>
      safely(async () => {
        const previous = await Comment.find({ requestId: request._id, deletedAt: null }).distinct(
          'authorId',
        );
        const skip = new Set(exclude);
        await deliver({
          access,
          request,
          actor,
          type: 'comment.added',
          title: `${actor.name} commented on ${request.key}`,
          body: comment.body,
          recipients: [request.createdBy, ...request.assigneeIds, ...previous].filter(
            (id) => !skip.has(String(id)),
          ),
          allow: (role) => canReadComment(role, comment.visibility),
        });
      }),

    /**
     * A notice for people in a project that is not about one request (for example new release
     * notes). In-app for everyone listed; an email too when the type sends emails.
     */
    projectNotice: (input: {
      access: ProjectAccess;
      actor: UserDoc | null;
      userIds: string[];
      type: NotificationType;
      title: string;
      body: string;
      url: string;
    }) =>
      safely(async () => {
        const ids = input.userIds.filter((id) => id !== input.actor?.id);
        await notifyInApp(realtime, {
          project: input.access.project,
          userIds: ids,
          type: input.type,
          title: input.title,
          body: input.body,
          url: input.url,
          actorId: input.actor?._id ?? null,
        });
        if (!EMAIL_NOTIFICATION_TYPES.includes(input.type) || ids.length === 0) return;
        const users = await User.find({ _id: { $in: ids }, deletedAt: null });
        for (const user of users) {
          if (!user.emailNotifications) continue;
          await queue
            .enqueue('email.send', {
              template: 'notification',
              to: user.email,
              data: {
                name: user.name,
                title: input.title,
                body: shorten(input.body),
                projectName: input.access.project.name,
                url: new URL(input.url, env.WEB_URL).toString(),
              },
            })
            .catch((error: unknown) =>
              logger.error({ err: error }, 'Could not queue notification email'),
            );
        }
      }),

    /** @mentions: the comment service already kept only people who may read the comment. */
    commentMentioned: (
      access: ProjectAccess,
      request: RequestDoc,
      comment: CommentDoc,
      actor: UserDoc,
      userIds: string[],
    ) =>
      safely(async () => {
        if (userIds.length === 0) return;
        await deliver({
          access,
          request,
          actor,
          type: 'comment.mentioned',
          title: `${actor.name} mentioned you on ${request.key}`,
          body: comment.body,
          recipients: userIds,
          allow: (role) => canReadComment(role, comment.visibility),
        });
      }),

    async list(user: UserDoc, limit = 30): Promise<NotificationList> {
      const [docs, unreadCount] = await Promise.all([
        Notification.find({ userId: user._id }).sort({ createdAt: -1 }).limit(Math.min(limit, 100)),
        Notification.countDocuments({ userId: user._id, readAt: null }),
      ]);
      const [projects, people] = await Promise.all([
        Project.find({ _id: { $in: docs.map((d) => d.projectId) } }).select('name'),
        peopleById(docs.flatMap((d) => (d.actorId ? [d.actorId] : []))),
      ]);
      const projectName = new Map(projects.map((p) => [p.id, p.name]));
      const toDto = (doc: NotificationDoc): NotificationDto => ({
        id: doc.id,
        type: doc.type,
        title: doc.title,
        body: doc.body,
        projectId: doc.projectId.toString(),
        projectName: projectName.get(doc.projectId.toString()) ?? 'A project',
        requestKey: doc.requestKey,
        url: doc.url,
        actor: doc.actorId ? (people.get(doc.actorId.toString()) ?? null) : null,
        readAt: doc.readAt?.toISOString() ?? null,
        createdAt: doc.createdAt.toISOString(),
      });
      return { notifications: docs.map(toDto), unreadCount };
    },

    /** Only ever touches the caller's own notifications. */
    async markRead(user: UserDoc, input: MarkNotificationsReadInput): Promise<void> {
      await Notification.updateMany(
        { userId: user._id, readAt: null, ...(input.all ? {} : { _id: { $in: input.ids ?? [] } }) },
        { $set: { readAt: new Date() } },
      );
    },
  };
}

export type NotificationService = ReturnType<typeof createNotificationService>;
