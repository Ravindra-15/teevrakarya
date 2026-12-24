import {
  ATTACH_WINDOW_MINUTES,
  MAX_COMMENT_ATTACHMENTS,
  allowedMoveTargets,
  can,
  canEditRequest,
  canWriteComment,
  isTeamRole,
  needsClientConfirmation,
  type AttachmentDto,
  type CommentDto,
  type HistoryEventDto,
  type MeetingDto,
  type PersonRef,
  type ProjectRole,
  type RequestCodeSummary,
  type RequestDto,
} from '@teevrakarya/shared';
import type { IAuditEvent } from './models/events.model';
import type { CommentDoc, MeetingDoc, RequestDoc } from './models/request.model';

export interface Viewer {
  userId: string;
  role: ProjectRole;
}

export interface RequestLookups {
  people: Map<string, PersonRef>;
  meetings: Map<string, { id: string; title: string; date: string }>;
  commentCounts: Map<string, number>;
  /** Linked code per request (counts only). */
  code: Map<string, RequestCodeSummary>;
}

const NO_CODE: RequestCodeSummary = { commits: 0, pullRequests: 0, progress: 'none' };

/** Fields that carry money or commercial terms. Stripped for everyone without commercial access. */
const COMMERCIAL_KEYS = ['estimate', 'isPaidChange', 'budgetStatus'] as const;

const iso = (date: Date | null | undefined) => (date ? date.toISOString() : null);

/**
 * One request as this viewer may see it. Commercial fields are added only for the project
 * manager and client owner; other team members see a paid change only as "Approved change".
 */
export function toRequestDto(
  request: RequestDoc,
  viewer: Viewer,
  lookups: RequestLookups,
): RequestDto {
  const isCreator = request.createdBy.toString() === viewer.userId;
  const isAssignee = request.assigneeIds.some((id) => id.toString() === viewer.userId);
  const confirmed = Boolean(request.confirmedAt);
  const archived = Boolean(request.archivedAt);
  const needsConfirmation = needsClientConfirmation(request);

  const dto: RequestDto = {
    id: request.id,
    key: request.key,
    number: request.number,
    title: request.title,
    description: request.description,
    type: request.type,
    priority: request.priority,
    status: request.status,
    internal: request.internal,
    assignees: request.assigneeIds.map(
      (id) => lookups.people.get(id.toString()) ?? { id: id.toString(), name: 'Former member' },
    ),
    dueDate: request.dueDate,
    meeting: request.meetingId
      ? (lookups.meetings.get(request.meetingId.toString()) ?? null)
      : null,
    createdBy: lookups.people.get(request.createdBy.toString()) ?? null,
    createdByRole: request.createdByRole,
    needsConfirmation,
    confirmedAt: iso(request.confirmedAt),
    approvedAt: iso(request.approvedAt),
    doneAt: iso(request.doneAt),
    acceptedAt: iso(request.acceptedAt),
    reopenCount: request.reopenCount,
    doneWhen: [...(request.doneWhen ?? [])],
    suggestedPriority: request.suggestedPriority ?? null,
    feedbackId: request.feedbackId?.toString() ?? null,
    code: lookups.code.get(request.id) ?? NO_CODE,
    rank: request.rank,
    version: request.version,
    archivedAt: iso(request.archivedAt),
    createdAt: request.createdAt.toISOString(),
    updatedAt: request.updatedAt.toISOString(),
    commentCount: lookups.commentCounts.get(request.id) ?? 0,
    can: {
      edit:
        !archived &&
        canEditRequest({
          role: viewer.role,
          isCreator,
          status: request.status,
          internal: request.internal,
          createdByRole: request.createdByRole,
        }),
      assign: !archived && can(viewer.role, 'request.assign'),
      setPriority: !archived && can(viewer.role, 'request.setPriority'),
      confirm:
        !archived &&
        viewer.role === 'client_owner' &&
        needsConfirmation &&
        !confirmed &&
        request.status === 'requested',
      archive: can(viewer.role, 'request.archive'),
      editCommercial: !archived && can(viewer.role, 'commercial.edit'),
      commentShared: canWriteComment(viewer.role, 'shared', request.internal),
      commentTeam: canWriteComment(viewer.role, 'team', request.internal),
      moveTo: archived
        ? []
        : allowedMoveTargets({
            role: viewer.role,
            from: request.status,
            isAssignee,
            internal: request.internal,
            confirmed: !needsConfirmation || confirmed,
          }),
    },
  };

  if (can(viewer.role, 'commercial.view')) {
    dto.isPaidChange = request.isPaidChange;
    dto.estimate = request.estimate
      ? { hours: request.estimate.hours, amountInr: request.estimate.amountInr }
      : null;
  } else if (isTeamRole(viewer.role) && request.isPaidChange) {
    dto.approvedChange = true;
  }
  return dto;
}

export function toCommentDto(
  comment: CommentDoc,
  viewer: Viewer,
  people: Map<string, PersonRef>,
  attachments: AttachmentDto[] = [],
  now = Date.now(),
): CommentDto {
  const isAuthor = comment.authorId.toString() === viewer.userId;
  const deleted = Boolean(comment.deletedAt);
  const author = people.get(comment.authorId.toString());
  return {
    id: comment.id,
    requestId: comment.requestId.toString(),
    parentId: comment.parentId?.toString() ?? null,
    body: deleted ? '' : comment.body,
    visibility: comment.visibility,
    mentions: deleted
      ? []
      : comment.mentionIds.flatMap((id) => {
          const person = people.get(id.toString());
          return person ? [person] : [];
        }),
    attachments: deleted ? [] : attachments,
    canAttach:
      !deleted &&
      isAuthor &&
      now - comment.createdAt.getTime() < ATTACH_WINDOW_MINUTES * 60_000 &&
      attachments.length < MAX_COMMENT_ATTACHMENTS,
    author: author ? { ...author, role: comment.authorRole } : null,
    createdAt: comment.createdAt.toISOString(),
    editedAt: iso(comment.editedAt),
    deleted,
    canEdit: !deleted && isAuthor,
    canDelete: !deleted && (isAuthor || can(viewer.role, 'comment.moderate')),
  };
}

export function toMeetingDto(meeting: MeetingDoc, requestCount: number): MeetingDto {
  return {
    id: meeting.id,
    title: meeting.title,
    date: meeting.date,
    requestCount,
    createdAt: meeting.createdAt.toISOString(),
  };
}

function stripCommercial(values: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!values) return null;
  const copy = { ...values };
  for (const key of COMMERCIAL_KEYS) delete copy[key];
  return Object.keys(copy).length > 0 ? copy : null;
}

export function toHistoryEventDto(
  event: IAuditEvent & { _id: { toString(): string } },
  viewer: Viewer,
  people: Map<string, PersonRef>,
): HistoryEventDto {
  const showCommercial = can(viewer.role, 'commercial.view');
  return {
    id: event._id.toString(),
    action: event.action,
    actor: event.actorId ? (people.get(event.actorId.toString()) ?? null) : null,
    actorRole: (event.actorRole as ProjectRole | null) ?? null,
    via: event.via,
    targetType: event.targetType,
    targetLabel: event.targetLabel,
    before: showCommercial ? event.before : stripCommercial(event.before),
    after: showCommercial ? event.after : stripCommercial(event.after),
    at: event.at.toISOString(),
  };
}
