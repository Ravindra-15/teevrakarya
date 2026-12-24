import type { PersonRef } from './dto';

/**
 * Live updates over Socket.io. Events carry only IDs, never content: each browser re-fetches
 * through the REST API, which applies that viewer's role rules. Events about internal tasks or
 * team-only comments go to the project's team room only, so clients never even learn they exist.
 */

export interface ProjectEvent {
  projectId: string;
}

export interface RequestEvent extends ProjectEvent {
  /** The request's key, e.g. TK-12. */
  key: string;
}

export interface FeedbackEvent extends ProjectEvent {
  feedbackId: string;
}

export interface AnswerEvent extends ProjectEvent {
  answerId: string;
}

export interface PresenceEvent extends ProjectEvent {
  people: PersonRef[];
}

export interface NotificationEvent {
  notificationId: string;
  title: string;
}

export type JoinResult = { ok: true; presence: PresenceEvent } | { ok: false; error: string };

export interface ServerToClientEvents {
  'request.changed': (event: RequestEvent) => void;
  'comment.changed': (event: RequestEvent) => void;
  'meeting.changed': (event: ProjectEvent) => void;
  /** Connected repositories changed (connected, imported, renamed, disconnected). Team only. */
  'repos.changed': (event: ProjectEvent) => void;
  /** A feedback batch changed (processed, draft created, screenshot removed). */
  'feedback.changed': (event: FeedbackEvent) => void;
  'members.changed': (event: ProjectEvent) => void;
  'project.changed': (event: ProjectEvent) => void;
  /** Your access to this project ended (for example you were removed). */
  'access.revoked': (event: ProjectEvent) => void;
  /** Your role changed: join the project room again to get the right events. */
  'access.changed': (event: ProjectEvent) => void;
  'notification.created': (event: NotificationEvent) => void;
  /** Your question or report is ready (sent to you only). */
  'assistant.answered': (event: AnswerEvent) => void;
  /** Release notes changed (drafts: team room only; published: everyone). */
  'release.changed': (event: ProjectEvent) => void;
  presence: (event: PresenceEvent) => void;
}

export interface ClientToServerEvents {
  'project:join': (projectId: string, ack: (result: JoinResult) => void) => void;
  'project:leave': (projectId: string) => void;
}

export const NOTIFICATION_TYPES = [
  'request.assigned',
  'request.needs_confirmation',
  'request.approved',
  'request.done',
  'request.reopened',
  'request.accepted',
  'comment.added',
  /** Someone mentioned you in a comment you can read. */
  'comment.mentioned',
  /** Project managers: a comment screenshot looked like an invoice or bank document. */
  'comment.held_attachment',
  /** New release notes were published for a project you are in. */
  'release.published',
  /** Your feedback was read and split into drafts. */
  'feedback.ready',
  /** Project managers: a screenshot looked like an invoice or bank document. */
  'feedback.held_upload',
  /** Leads: a force-push removed commits that were linked to requests. */
  'code.force_push',
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** These also send an email (unless the person turned notification emails off). */
export const EMAIL_NOTIFICATION_TYPES: readonly NotificationType[] = [
  'request.assigned',
  'request.needs_confirmation',
  'request.done',
  'request.reopened',
  'comment.added',
  'comment.mentioned',
  'release.published',
];

export interface NotificationDto {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  projectId: string;
  projectName: string;
  requestKey: string | null;
  /** In-app path to open, e.g. /app/projects/:id/board?request=TK-12 or a feedback page */
  url: string;
  actor: PersonRef | null;
  readAt: string | null;
  createdAt: string;
}

export interface NotificationList {
  notifications: NotificationDto[];
  unreadCount: number;
}
