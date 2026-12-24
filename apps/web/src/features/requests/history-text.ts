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

const CODE_REASONS: Record<string, string> = {
  commit_linked: 'a commit was linked',
  pull_request_opened: 'a pull request was opened',
  pull_request_merged: 'the code was merged',
};

const codeRef = (after: Record<string, unknown>) =>
  `${typeof after.repository === 'string' ? `${after.repository} ` : ''}${
    after.kind === 'pull_request' ? 'pull request ' : 'commit '
  }${typeof after.ref === 'string' ? after.ref : ''}`.trim();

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
      return `moved ${label} from ${statusLabel(before.status)} to ${statusLabel(after.status)}${
        typeof after.reason === 'string'
          ? ` (${CODE_REASONS[after.reason] ?? 'code activity'})`
          : ''
      }`;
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
    case 'comment.screenshots_added':
      return `added ${count(after.count, 'screenshot', 'screenshots')} to a comment on ${label}`;
    case 'release.drafted':
      return `drafted release notes “${label}”`;
    case 'release.edited':
      return `edited the release notes draft “${label}”`;
    case 'release.polish_requested':
      return `asked AI to polish the release notes “${label}”`;
    case 'release.published':
      return `published release notes “${label}”`;
    case 'release.deleted':
      return `deleted the release notes draft “${label}”`;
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
    case 'code.linked':
      return `linked ${codeRef(after)} to ${label}${after.manual ? '' : ' (found on GitHub)'}`;
    case 'code.unlinked':
      return `unlinked ${codeRef(after)} from ${label}`;
    case 'code.removed':
      return `noticed ${codeRef(after)} on ${label} was removed by a force-push`;
    case 'code.restored':
      return `noticed ${codeRef(after)} on ${label} is back`;
    case 'code.pr_merged':
      return `saw ${codeRef(after)} for ${label} merged`;
    case 'code.pr_closed':
      return `saw ${codeRef(after)} for ${label} closed without merging`;
    case 'code.pr_reopened':
      return `saw ${codeRef(after)} for ${label} reopened`;
    case 'code.suggested':
      return `suggested ${codeRef(after)} for ${label}${typeof after.score === 'number' ? ` (${after.score}% match)` : ''}`;
    case 'code.suggestion_confirmed':
      return `confirmed the suggested ${codeRef(after)} for ${label}`;
    case 'code.suggestion_rejected':
      return `rejected the suggested ${codeRef(after)} for ${label}`;
    case 'code.repo_needed':
      return `said ${label} needs ${typeof after.repository === 'string' ? after.repository : 'a repository'}`;
    case 'code.repo_not_needed':
      return `said ${label} does not need ${typeof after.repository === 'string' ? after.repository : 'a repository'}`;
    case 'github.linked':
      return `connected the GitHub account ${typeof after.account === 'string' ? after.account : ''}`.trim();
    case 'repo.connected':
      return `connected the repository ${label}`;
    case 'repo.updated':
      return `updated the repository ${label}`;
    case 'repo.disconnected':
      return `disconnected the repository ${label}${typeof after.reason === 'string' ? ` (${after.reason.toLowerCase()})` : ''}`;
    case 'repo.imported':
      return `imported recent history of ${label}: ${count(after.linked, 'link', 'links')} to requests`;
    case 'repo.member_limited':
      return 'changed which repositories a developer works on';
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
