import {
  PROJECT_ROLE_LABELS,
  REQUEST_STATUS_LABELS,
  type HistoryEventDto,
  type ProjectRole,
  type RequestStatus,
} from '@teevrakarya/shared';

const statusLabel = (value: unknown) =>
  typeof value === 'string' && value in REQUEST_STATUS_LABELS
    ? REQUEST_STATUS_LABELS[value as RequestStatus]
    : 'another column';

const roleLabel = (value: unknown) =>
  typeof value === 'string' && value in PROJECT_ROLE_LABELS
    ? PROJECT_ROLE_LABELS[value as ProjectRole].toLowerCase()
    : 'a member';

const FIELD_NAMES: Record<string, string> = {
  title: 'title',
  descriptionChanged: 'description',
  type: 'type',
  priority: 'priority',
  dueDate: 'due date',
  assigneeIds: 'assignees',
  meetingId: 'meeting',
  isPaidChange: 'paid-change flag',
  estimate: 'estimate',
  name: 'name',
  description: 'description',
  budgetStatus: 'budget status',
  doneWhen: 'done-when checks',
};

const count = (value: unknown, one: string, many: string) =>
  typeof value === 'number' ? `${value} ${value === 1 ? one : many}` : many;

/** A plain sentence for a history entry, without the actor ("moved TK-3 from Approved to In progress"). */
export function describeEvent(event: HistoryEventDto): string {
  const label = event.targetLabel ?? 'an item';
  const after = event.after ?? {};
  const before = event.before ?? {};
  switch (event.action) {
    case 'request.created':
      return `created ${label}${after.fromFeedback ? ' from feedback' : ''}${typeof after.title === 'string' ? `: “${after.title}”` : ''}`;
    case 'request.updated': {
      const fields = Object.keys(after)
        .map((key) => FIELD_NAMES[key])
        .filter(Boolean);
      return fields.length ? `changed the ${fields.join(', ')} of ${label}` : `updated ${label}`;
    }
    case 'request.moved':
      return `moved ${label} from ${statusLabel(before.status)} to ${statusLabel(after.status)}`;
    case 'request.approved':
      return `approved ${label}`;
    case 'request.confirmed':
      return `confirmed ${label} for the team`;
    case 'request.accepted':
      return `accepted ${label}`;
    case 'request.reopened':
      return `reopened ${label}`;
    case 'request.archived':
      return `archived ${label}`;
    case 'request.restored':
      return `restored ${label}`;
    case 'comment.created':
      return `commented on ${label}${after.visibility === 'team' ? ' (team only)' : ''}`;
    case 'comment.edited':
      return `edited a comment on ${label}`;
    case 'comment.removed':
      return `removed a comment on ${label}`;
    case 'meeting.created':
      return `added the meeting “${label}”`;
    case 'meeting.updated':
      return `updated the meeting “${label}”`;
    case 'project.created':
      return 'created the project';
    case 'project.updated': {
      const fields = Object.keys(after)
        .map((key) => FIELD_NAMES[key])
        .filter(Boolean);
      return fields.length ? `changed the project ${fields.join(', ')}` : 'updated the project';
    }
    case 'invite.created':
      return `invited ${typeof after.email === 'string' ? after.email : 'someone'} as ${roleLabel(after.role)}`;
    case 'invite.resent':
      return `resent an invite to ${typeof after.email === 'string' ? after.email : 'someone'}`;
    case 'invite.revoked':
      return `cancelled an invite for ${typeof before.email === 'string' ? before.email : 'someone'}`;
    case 'invite.accepted':
      return `joined the project as ${roleLabel(after.role)}`;
    case 'project.member_role_changed':
      return `changed a member’s role from ${roleLabel(before.role)} to ${roleLabel(after.role)}`;
    case 'project.member_removed':
      return `removed a member (${roleLabel(before.role)})`;
    case 'project.member_left':
      return 'left the project';
    case 'feedback.submitted':
      return typeof after.screenshots === 'number' && after.screenshots > 0
        ? `sent feedback with ${count(after.screenshots, 'screenshot', 'screenshots')}`
        : 'sent feedback';
    case 'feedback.processed':
      return `split feedback into ${count(after.drafts, 'draft request', 'draft requests')}`;
    case 'feedback.deleted':
      return 'deleted feedback';
    case 'upload.flagged':
      return 'held back a screenshot that looked like an invoice or bank document';
    case 'upload.released':
      return 'released a held-back screenshot';
    case 'upload.deleted':
      return 'deleted a screenshot';
    default:
      return event.action.replace(/[._]/g, ' ');
  }
}

export const HISTORY_SCOPE_TEXT = {
  all: 'You see every change in this project.',
  code_and_own: 'You see code events and your own changes.',
  own: 'You see your own changes.',
  client: 'You see changes made by your side (the client).',
} as const;

/** Any of these lets a role open the History tab (the server decides what it contains). */
export const HISTORY_PERMISSIONS = [
  'history.viewAll',
  'history.viewCodeEvents',
  'history.viewOwnActions',
  'history.viewClientActions',
] as const;
