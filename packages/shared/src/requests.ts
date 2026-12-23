import { can } from './permissions';
import { isClientRole, isTeamRole, type ProjectRole } from './roles';

/** Board columns, left to right. */
export const REQUEST_STATUSES = [
  'requested',
  'approved',
  'in_progress',
  'in_review',
  'done',
  'client_accepted',
] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];

export const REQUEST_STATUS_LABELS: Record<RequestStatus, string> = {
  requested: 'Requested',
  approved: 'Approved',
  in_progress: 'In progress',
  in_review: 'In review',
  done: 'Done',
  client_accepted: 'Client accepted',
};

/** The team moves work freely between these columns. */
export const WORK_STATUSES = [
  'approved',
  'in_progress',
  'in_review',
  'done',
] as const satisfies readonly RequestStatus[];

export const REQUEST_TYPES = ['bug', 'change', 'feature'] as const;
export type RequestType = (typeof REQUEST_TYPES)[number];
export const REQUEST_TYPE_LABELS: Record<RequestType, string> = {
  bug: 'Bug',
  change: 'Change',
  feature: 'Feature',
};

export const REQUEST_PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;
export type RequestPriority = (typeof REQUEST_PRIORITIES)[number];
export const REQUEST_PRIORITY_LABELS: Record<RequestPriority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};

export const COMMENT_VISIBILITIES = ['shared', 'team'] as const;
export type CommentVisibility = (typeof COMMENT_VISIBILITIES)[number];

/** Request IDs look like TK-12. */
export const REQUEST_KEY_PATTERN = /^[A-Z]{2,5}-\d{1,7}$/;

function isWorkStatus(status: RequestStatus): boolean {
  return (WORK_STATUSES as readonly RequestStatus[]).includes(status);
}

/** Requests from client members wait for the client owner's confirmation before approval. */
export function needsClientConfirmation(input: {
  createdByRole: ProjectRole;
  internal: boolean;
}): boolean {
  return !input.internal && input.createdByRole === 'client_member';
}

/** Internal tasks are team-only: clients never see them, their comments or their history. */
export function canViewRequest(role: ProjectRole, internal: boolean): boolean {
  return !internal || isTeamRole(role);
}

export interface MoveContext {
  role: ProjectRole;
  from: RequestStatus;
  to: RequestStatus;
  isAssignee: boolean;
  internal: boolean;
  /** True when no client confirmation is needed, or it has been given. */
  confirmed: boolean;
}

export type MoveCheck = { ok: true } | { ok: false; reason: string };

const deny = (reason: string): MoveCheck => ({ ok: false, reason });

/**
 * Who may move a card where. The server enforces this; the board uses it to offer only valid moves.
 * - The project manager approves (Requested → Approved), once the client has confirmed.
 * - PMs and tech leads move any approved card between the work columns; developers only cards assigned to them.
 * - Only the client owner accepts finished work (Done → Client accepted) or reopens it (→ In progress).
 * - Internal tasks skip approval and client acceptance.
 */
export function checkMove(ctx: MoveContext): MoveCheck {
  const { role, from, to, internal } = ctx;
  const canMoveCard =
    can(role, 'request.move') || (can(role, 'request.moveAssigned') && ctx.isAssignee);

  if (from === to) {
    // Reordering inside a column.
    return canMoveCard ? { ok: true } : deny('You can only reorder cards you are allowed to move.');
  }

  if (isClientRole(role)) {
    if (!can(role, 'work.acceptOrReopen')) return deny('Only the team moves cards on the board.');
    if (internal) return deny('Internal tasks are managed by the team.');
    if (from === 'done' && to === 'client_accepted') return { ok: true };
    if ((from === 'done' || from === 'client_accepted') && to === 'in_progress')
      return { ok: true };
    return deny('You can accept finished work or reopen it.');
  }

  if (to === 'client_accepted') return deny('Only the client owner can accept finished work.');
  if (from === 'client_accepted')
    return deny('Accepted work can only be reopened by the client owner.');

  if (from === 'requested' && to === 'approved') {
    if (!can(role, 'request.approveScope'))
      return deny('Only the project manager approves requests.');
    if (!ctx.confirmed) return deny('The client owner needs to confirm this request first.');
    return { ok: true };
  }
  if (to === 'requested') {
    if (internal) return deny('Internal tasks do not need approval.');
    if (from === 'approved' && can(role, 'request.approveScope')) return { ok: true };
    return deny('Only the project manager can send an approved request back.');
  }
  if (from === 'requested') return deny('Approve the request before work starts.');

  if (isWorkStatus(from) && isWorkStatus(to)) {
    return canMoveCard
      ? { ok: true }
      : deny('Developers can move only the cards assigned to them.');
  }
  return deny('That move is not allowed.');
}

/** Columns a person may move this card to (for menus on touch screens and keyboards). */
export function allowedMoveTargets(ctx: Omit<MoveContext, 'to'>): RequestStatus[] {
  return REQUEST_STATUSES.filter((to) => to !== ctx.from && checkMove({ ...ctx, to }).ok);
}

/** Reopening sends work back with the client's reason, so it is required. */
export function isReopen(from: RequestStatus, to: RequestStatus): boolean {
  return (from === 'done' || from === 'client_accepted') && to === 'in_progress';
}

/**
 * Editing title, description and type: PMs and tech leads always; the person who created it while
 * it is still waiting for approval (or anytime for their own internal task); the client owner for
 * client requests that are still waiting.
 */
export function canEditRequest(input: {
  role: ProjectRole;
  isCreator: boolean;
  status: RequestStatus;
  internal: boolean;
  createdByRole: ProjectRole;
}): boolean {
  if (can(input.role, 'request.editAny')) return true;
  if (input.isCreator && (input.status === 'requested' || input.internal)) return true;
  return (
    input.role === 'client_owner' &&
    isClientRole(input.createdByRole) &&
    input.status === 'requested'
  );
}

/** Team-only comments are for team roles. Shared comments are for everyone who can see the request. */
export function canReadComment(role: ProjectRole, visibility: CommentVisibility): boolean {
  return visibility === 'shared' || can(role, 'comment.teamOnly');
}

export function canWriteComment(
  role: ProjectRole,
  visibility: CommentVisibility,
  requestInternal: boolean,
): boolean {
  if (!canViewRequest(role, requestInternal)) return false;
  return canReadComment(role, visibility);
}

/** Where a new card starts: internal tasks go straight to Approved, everything else to Requested. */
export function initialStatus(internal: boolean): RequestStatus {
  return internal ? 'approved' : 'requested';
}
