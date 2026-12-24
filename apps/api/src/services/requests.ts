import {
  TEAM_ROLES,
  can,
  canEditRequest,
  canReadComment,
  canViewRequest,
  checkMove,
  initialStatus,
  isReopen,
  isTeamRole,
  needsClientConfirmation,
  requestKeySchema,
  type ArchiveRequestInput,
  type CreateRequestInput,
  type MoveRequestInput,
  type PersonRef,
  type RequestDto,
  type RequestCodeSummary,
  type RequestPriority,
  type UpdateRequestInput,
  type VersionOnlyInput,
} from '@teevrakarya/shared';
import { Types, type ClientSession } from 'mongoose';
import { withTransaction } from '../db/connect';
import { AppError, badRequest, conflict, forbidden, notFound } from '../lib/errors';
import { CodeLink } from '../models/github.model';
import { Project, ProjectMembership } from '../models/project.model';
import {
  Comment,
  Meeting,
  WorkRequest,
  type IRequest,
  type RequestDoc,
} from '../models/request.model';
import { User, type UserDoc } from '../models/user.model';
import { WorkspaceMembership } from '../models/workspace.model';
import { toRequestDto, type RequestLookups, type Viewer } from '../request-serializers';
import type { Realtime } from '../realtime/types';
import type { ProjectAccess } from './access';
import { recordAudit } from './audit';
import type { NotificationService } from './notifications';
import type { RequestMeta } from './types';

const versionConflict = (currentVersion: number) =>
  conflict(
    'VERSION_CONFLICT',
    'Someone else changed this request. Refresh to see the latest version.',
    {
      details: { currentVersion },
    },
  );

export interface CreateRequestOptions {
  /** The client's or AI's suggestion when the request comes from feedback. */
  suggestedPriority?: RequestPriority | null;
  feedbackId?: Types.ObjectId | null;
  /** Runs inside the creating transaction; throwing undoes the whole creation. */
  onCreate?: (request: RequestDoc, session: ClientSession) => Promise<void>;
}

/** Linked commits and pull requests per request, and how far the code has got. */
async function codeSummaries(ids: Types.ObjectId[]): Promise<Map<string, RequestCodeSummary>> {
  if (ids.length === 0) return new Map();
  const rows = await CodeLink.aggregate<{
    _id: { requestId: Types.ObjectId; kind: string; state: string };
    count: number;
  }>([
    { $match: { requestId: { $in: ids }, state: { $nin: ['dismissed', 'suggested'] } } },
    {
      $group: {
        _id: { requestId: '$requestId', kind: '$kind', state: '$state' },
        count: { $sum: 1 },
      },
    },
  ]);
  const summaries = new Map<string, RequestCodeSummary>();
  for (const row of rows) {
    const key = row._id.requestId.toString();
    const summary = summaries.get(key) ?? { commits: 0, pullRequests: 0, progress: 'none' };
    if (row._id.kind === 'commit' && row._id.state === 'linked') summary.commits += row.count;
    if (row._id.kind === 'pull_request') summary.pullRequests += row.count;
    const rank = { none: 0, working: 1, in_review: 2, merged: 3 } as const;
    const progress: RequestCodeSummary['progress'] =
      row._id.kind === 'pull_request' && row._id.state === 'merged'
        ? 'merged'
        : row._id.kind === 'pull_request' && row._id.state === 'open'
          ? 'in_review'
          : row._id.state === 'removed'
            ? 'none'
            : 'working';
    if (rank[progress] > rank[summary.progress]) summary.progress = progress;
    summaries.set(key, summary);
  }
  return summaries;
}

export function viewerOf(access: ProjectAccess, userId: string): Viewer {
  return { userId, role: access.role };
}

/** Names for a set of user ids (deleted accounts show as "Deleted user"). */
export async function peopleById(
  ids: (Types.ObjectId | string)[],
): Promise<Map<string, PersonRef>> {
  const unique = [...new Set(ids.map(String))];
  if (unique.length === 0) return new Map();
  const users = await User.find({ _id: { $in: unique } }).select('name');
  return new Map(users.map((user) => [user.id, { id: user.id, name: user.name }]));
}

/** Finds a request by its key (TK-12) inside the project; hidden or unknown requests are 404. */
export async function findRequest(access: ProjectAccess, key: string): Promise<RequestDoc> {
  const parsed = requestKeySchema.safeParse(key);
  if (!parsed.success) throw notFound('Request not found.');
  const number = Number(parsed.data.split('-')[1]);
  const request = await WorkRequest.findOne({ projectId: access.project._id, number });
  if (!request || !canViewRequest(access.role, request.internal))
    throw notFound('Request not found.');
  return request;
}

export function createRequestService({
  realtime,
  notifications,
  onContentChanged,
}: {
  realtime: Realtime;
  notifications: NotificationService;
  /** Called after a request's title, details or done-when checks change (e.g. to re-embed it). */
  onContentChanged?: (request: RequestDoc) => void;
}) {
  /** Tells everyone who may see this request that it changed (IDs only; they re-fetch). */
  function publish(access: ProjectAccess, request: RequestDoc) {
    realtime.toProject(access.project.id, request.internal ? 'team' : 'all', 'request.changed', {
      projectId: access.project.id,
      key: request.key,
    });
  }

  async function buildLookups(requests: RequestDoc[], viewer: Viewer): Promise<RequestLookups> {
    const meetingIds = [
      ...new Set(requests.flatMap((r) => (r.meetingId ? [r.meetingId.toString()] : []))),
    ];
    const counts = await Comment.aggregate<{ _id: Types.ObjectId; count: number }>([
      {
        $match: {
          requestId: { $in: requests.map((r) => r._id) },
          deletedAt: null,
          ...(canReadComment(viewer.role, 'team') ? {} : { visibility: 'shared' }),
        },
      },
      { $group: { _id: '$requestId', count: { $sum: 1 } } },
    ]);
    const [people, meetings] = await Promise.all([
      peopleById(requests.flatMap((r) => [...r.assigneeIds, r.createdBy])),
      meetingIds.length ? Meeting.find({ _id: { $in: meetingIds } }) : Promise.resolve([]),
    ]);
    return {
      people,
      meetings: new Map(meetings.map((m) => [m.id, { id: m.id, title: m.title, date: m.date }])),
      commentCounts: new Map(counts.map((c) => [c._id.toString(), c.count])),
      code: await codeSummaries(requests.map((r) => r._id)),
    };
  }

  async function toDtos(requests: RequestDoc[], viewer: Viewer): Promise<RequestDto[]> {
    const lookups = await buildLookups(requests, viewer);
    return requests.map((request) => toRequestDto(request, viewer, lookups));
  }

  async function toDto(request: RequestDoc, viewer: Viewer): Promise<RequestDto> {
    const [dto] = await toDtos([request], viewer);
    if (!dto) throw notFound('Request not found.');
    return dto;
  }

  /** Assignees must be on the project's team (or workspace owners/admins, who manage every project). */
  async function validateAssignees(
    access: ProjectAccess,
    ids: string[],
  ): Promise<Types.ObjectId[]> {
    const unique = [...new Set(ids)];
    if (unique.length === 0) return [];
    const [members, admins] = await Promise.all([
      ProjectMembership.find({
        projectId: access.project._id,
        userId: { $in: unique },
        role: { $in: [...TEAM_ROLES] },
      }),
      WorkspaceMembership.find({
        workspaceId: access.project.workspaceId,
        userId: { $in: unique },
        role: { $in: ['owner', 'admin'] },
      }),
    ]);
    const allowed = new Set([...members, ...admins].map((m) => m.userId.toString()));
    if (unique.some((id) => !allowed.has(id))) {
      const message = 'Only people on this project’s team can be assigned.';
      throw badRequest('VALIDATION_ERROR', message, { fieldErrors: { assigneeIds: message } });
    }
    return unique.map((id) => new Types.ObjectId(id));
  }

  async function validateMeeting(access: ProjectAccess, meetingId: string | null | undefined) {
    if (!meetingId) return null;
    const exists = await Meeting.exists({ _id: meetingId, projectId: access.project._id });
    if (!exists) {
      throw badRequest('VALIDATION_ERROR', 'That meeting is not in this project.', {
        fieldErrors: { meetingId: 'Choose a meeting from this project.' },
      });
    }
    return new Types.ObjectId(meetingId);
  }

  function ensureVersion(request: RequestDoc, version: number) {
    if (request.version !== version) throw versionConflict(request.version);
  }

  /** Writes only if nobody changed the request since `version` (no silent overwrites). */
  async function saveVersioned(
    request: RequestDoc,
    version: number,
    set: Partial<IRequest>,
    session?: ClientSession,
    inc: Record<string, number> = {},
  ): Promise<RequestDoc> {
    const updated = await WorkRequest.findOneAndUpdate(
      { _id: request._id, version },
      { $set: set, $inc: { version: 1, ...inc } },
      { returnDocument: 'after', session },
    );
    if (!updated) throw versionConflict(request.version);
    return updated;
  }

  function audit(
    access: ProjectAccess,
    request: RequestDoc,
    entry: {
      actorId: Types.ObjectId | string;
      action: string;
      before?: Record<string, unknown> | null;
      after?: Record<string, unknown> | null;
      meta: RequestMeta;
    },
    session?: ClientSession,
  ) {
    return recordAudit(
      {
        ...entry,
        actorRole: access.role,
        teamOnly: request.internal,
        targetType: 'request',
        targetId: request._id,
        targetLabel: request.key,
        projectId: access.project._id,
        workspaceId: access.project.workspaceId,
      },
      session,
    );
  }

  return {
    findRequest,
    toDto,

    /** Board data. Clients never receive internal tasks; archived requests are a separate view. */
    async list(
      access: ProjectAccess,
      user: UserDoc,
      query: { archived?: 'true' | 'false' },
    ): Promise<RequestDto[]> {
      const archived = query.archived === 'true';
      if (
        archived &&
        !can(access.role, 'request.archive') &&
        !can(access.role, 'request.editAny')
      ) {
        throw forbidden('Only project managers and tech leads can see archived requests.');
      }
      const requests = await WorkRequest.find({
        projectId: access.project._id,
        archivedAt: archived ? { $ne: null } : null,
        ...(isTeamRole(access.role) ? {} : { internal: false }),
      })
        .sort({ rank: 1 })
        .limit(1000);
      return toDtos(requests, viewerOf(access, user.id));
    },

    async get(access: ProjectAccess, user: UserDoc, key: string): Promise<RequestDto> {
      return toDto(await findRequest(access, key), viewerOf(access, user.id));
    },

    async create(
      access: ProjectAccess,
      user: UserDoc,
      input: CreateRequestInput,
      meta: RequestMeta,
      options: CreateRequestOptions = {},
    ): Promise<RequestDto> {
      const role = access.role;
      // Developers can create internal tasks only; clients can never create internal tasks.
      const internal = input.internal ?? !can(role, 'request.submit');
      if (internal && !can(role, 'request.createInternal'))
        throw forbidden('Only the team can create internal tasks.');
      if (!internal && !can(role, 'request.submit'))
        throw forbidden('Developers can create internal tasks only.');
      if (input.priority !== undefined && !can(role, 'request.setPriority')) {
        throw forbidden('Only the project manager sets priority.');
      }
      if ((input.assigneeIds?.length || input.dueDate) && !can(role, 'request.assign')) {
        throw forbidden('Only project managers and tech leads assign work and set due dates.');
      }
      if (
        (input.isPaidChange !== undefined || input.estimate !== undefined) &&
        !can(role, 'commercial.edit')
      ) {
        throw forbidden('Only the project manager sets estimates.');
      }
      const assigneeIds = await validateAssignees(access, input.assigneeIds ?? []);
      const meetingId = await validateMeeting(access, input.meetingId);
      const now = new Date();

      const request = await withTransaction(async (session) => {
        const project = await Project.findOneAndUpdate(
          { _id: access.project._id },
          { $inc: { counter: 1 } },
          { returnDocument: 'after', session },
        );
        if (!project) throw notFound('Project not found.');
        const created = new WorkRequest({
          projectId: project._id,
          workspaceId: project.workspaceId,
          number: project.counter,
          key: `${project.keyPrefix}-${project.counter}`,
          title: input.title,
          description: input.description ?? '',
          type: input.type,
          priority: input.priority ?? 'medium',
          status: initialStatus(internal),
          internal,
          assigneeIds,
          dueDate: input.dueDate ?? null,
          meetingId,
          createdBy: user._id,
          createdByRole: role,
          confirmedAt: needsClientConfirmation({ createdByRole: role, internal }) ? null : now,
          approvedAt: internal ? now : null,
          isPaidChange: input.isPaidChange ?? false,
          estimate: input.estimate ?? null,
          doneWhen: input.doneWhen ?? [],
          suggestedPriority: options.suggestedPriority ?? null,
          feedbackId: options.feedbackId ?? null,
          rank: -now.getTime(),
        });
        await created.save({ session });
        // Lets callers (feedback drafts) record the link in the same transaction.
        await options.onCreate?.(created, session);
        await audit(
          access,
          created,
          {
            actorId: user._id,
            action: 'request.created',
            after: {
              title: created.title,
              type: created.type,
              status: created.status,
              internal,
              ...(options.feedbackId ? { fromFeedback: true } : {}),
            },
            meta,
          },
          session,
        );
        return created;
      });
      publish(access, request);
      onContentChanged?.(request);
      await notifications.requestCreated(access, request, user);
      if (request.assigneeIds.length)
        await notifications.requestAssigned(access, request, user, request.assigneeIds);
      return toDto(request, viewerOf(access, user.id));
    },

    async update(
      access: ProjectAccess,
      user: UserDoc,
      key: string,
      input: UpdateRequestInput,
      meta: RequestMeta,
    ): Promise<RequestDto> {
      const request = await findRequest(access, key);
      if (request.archivedAt)
        throw badRequest('VALIDATION_ERROR', 'Restore this request before editing it.');
      ensureVersion(request, input.version);
      const role = access.role;
      const editsDetails =
        input.title !== undefined ||
        input.description !== undefined ||
        input.type !== undefined ||
        input.doneWhen !== undefined;
      const mayEdit = canEditRequest({
        role,
        isCreator: request.createdBy.equals(user._id),
        status: request.status,
        internal: request.internal,
        createdByRole: request.createdByRole,
      });
      if (editsDetails && !mayEdit) throw forbidden('You can’t edit this request.');
      if (input.priority !== undefined && !can(role, 'request.setPriority')) {
        throw forbidden('Only the project manager sets priority.');
      }
      if (
        (input.assigneeIds !== undefined || input.dueDate !== undefined) &&
        !can(role, 'request.assign')
      ) {
        throw forbidden('Only project managers and tech leads assign work and set due dates.');
      }
      if (input.meetingId !== undefined && !mayEdit && !can(role, 'request.assign')) {
        throw forbidden('You can’t change the meeting of this request.');
      }
      if (
        (input.isPaidChange !== undefined || input.estimate !== undefined) &&
        !can(role, 'commercial.edit')
      ) {
        throw forbidden('Only the project manager sets estimates.');
      }

      const set: Partial<IRequest> = {};
      const before: Record<string, unknown> = {};
      const after: Record<string, unknown> = {};
      const track = <K extends keyof IRequest>(
        field: K,
        next: IRequest[K],
        previous: IRequest[K],
        label: string = field,
      ) => {
        if (JSON.stringify(next) === JSON.stringify(previous)) return;
        set[field] = next;
        before[label] = previous;
        after[label] = next;
      };

      if (input.title !== undefined) track('title', input.title, request.title);
      if (input.description !== undefined && input.description !== request.description) {
        set.description = input.description;
        after.descriptionChanged = true;
      }
      if (input.type !== undefined) track('type', input.type, request.type);
      if (input.doneWhen !== undefined) {
        track('doneWhen', input.doneWhen, [...(request.doneWhen ?? [])]);
      }
      if (input.priority !== undefined) track('priority', input.priority, request.priority);
      if (input.dueDate !== undefined) track('dueDate', input.dueDate, request.dueDate);
      if (input.assigneeIds !== undefined) {
        const next = await validateAssignees(access, input.assigneeIds);
        track('assigneeIds', next, request.assigneeIds);
      }
      if (input.meetingId !== undefined) {
        track('meetingId', await validateMeeting(access, input.meetingId), request.meetingId);
      }
      if (input.isPaidChange !== undefined)
        track('isPaidChange', input.isPaidChange, request.isPaidChange);
      if (input.estimate !== undefined) {
        const previous = request.estimate
          ? { hours: request.estimate.hours, amountInr: request.estimate.amountInr }
          : null;
        track('estimate', input.estimate, previous);
      }

      if (Object.keys(set).length === 0) return toDto(request, viewerOf(access, user.id));
      const updated = await withTransaction(async (session) => {
        const saved = await saveVersioned(request, input.version, set, session);
        await audit(
          access,
          saved,
          { actorId: user._id, action: 'request.updated', before, after, meta },
          session,
        );
        return saved;
      });
      publish(access, updated);
      if ('title' in set || 'description' in set || 'doneWhen' in set) onContentChanged?.(updated);
      if (input.assigneeIds !== undefined) {
        const before = new Set(request.assigneeIds.map(String));
        const added = updated.assigneeIds.filter((id) => !before.has(id.toString()));
        if (added.length) await notifications.requestAssigned(access, updated, user, added);
      }
      return toDto(updated, viewerOf(access, user.id));
    },

    /** Moves (or reorders) a card. The shared rules decide who may move it where. */
    /**
     * Moves a card. Reopening needs a reason and accepting may carry a note: both are posted as
     * a shared comment, whose id comes back so screenshots can be added to it.
     */
    async move(
      access: ProjectAccess,
      user: UserDoc,
      key: string,
      input: MoveRequestInput,
      meta: RequestMeta,
    ): Promise<{ request: RequestDto; commentId: string | null }> {
      let commentId: string | null = null;
      const request = await findRequest(access, key);
      if (request.archivedAt)
        throw new AppError(400, 'MOVE_NOT_ALLOWED', 'Restore this request before moving it.');
      ensureVersion(request, input.version);
      const from = request.status;
      const to = input.status;
      const check = checkMove({
        role: access.role,
        from,
        to,
        isAssignee: request.assigneeIds.some((id) => id.equals(user._id)),
        internal: request.internal,
        confirmed: !needsClientConfirmation(request) || Boolean(request.confirmedAt),
      });
      if (!check.ok) throw new AppError(403, 'MOVE_NOT_ALLOWED', check.reason);

      const reopening = isReopen(from, to);
      if (reopening && !input.comment) {
        const message = 'Tell the team what needs another look.';
        throw badRequest('VALIDATION_ERROR', message, { fieldErrors: { comment: message } });
      }

      const now = new Date();
      const set: Partial<IRequest> = {
        status: to,
        rank: input.rank ?? (from === to ? request.rank : -now.getTime()),
      };
      if (from !== to) {
        if (from === 'requested' && to === 'approved')
          Object.assign(set, { approvedAt: now, approvedBy: user._id });
        if (to === 'requested') Object.assign(set, { approvedAt: null, approvedBy: null });
        if (to === 'done') set.doneAt = now;
        else if (to !== 'client_accepted') set.doneAt = null;
        if (to === 'client_accepted') set.acceptedAt = now;
        if (reopening) set.acceptedAt = null;
      }

      const updated = await withTransaction(async (session) => {
        const saved = await saveVersioned(
          request,
          input.version,
          set,
          session,
          reopening ? { reopenCount: 1 } : {},
        );
        if (from === to) return saved;
        if ((reopening || to === 'client_accepted') && input.comment) {
          const comment = new Comment({
            projectId: request.projectId,
            requestId: request._id,
            authorId: user._id,
            authorRole: access.role,
            body: input.comment,
            visibility: 'shared',
          });
          await comment.save({ session });
          commentId = comment.id;
        }
        const action = reopening
          ? 'request.reopened'
          : to === 'client_accepted'
            ? 'request.accepted'
            : from === 'requested' && to === 'approved'
              ? 'request.approved'
              : 'request.moved';
        await audit(
          access,
          saved,
          { actorId: user._id, action, before: { status: from }, after: { status: to }, meta },
          session,
        );
        return saved;
      });
      publish(access, updated);
      if (from !== to) await notifications.requestMoved(access, updated, user, from, to);
      return { request: await toDto(updated, viewerOf(access, user.id)), commentId };
    },

    /** The client owner confirms a client member's request so the PM can approve it. */
    async confirm(
      access: ProjectAccess,
      user: UserDoc,
      key: string,
      input: VersionOnlyInput,
      meta: RequestMeta,
    ): Promise<RequestDto> {
      if (!can(access.role, 'request.confirm'))
        throw forbidden('Only the client owner confirms requests.');
      const request = await findRequest(access, key);
      if (
        !needsClientConfirmation(request) ||
        request.confirmedAt ||
        request.status !== 'requested' ||
        request.archivedAt
      ) {
        throw badRequest('VALIDATION_ERROR', 'This request does not need confirmation.');
      }
      ensureVersion(request, input.version);
      const updated = await withTransaction(async (session) => {
        const saved = await saveVersioned(
          request,
          input.version,
          { confirmedAt: new Date(), confirmedBy: user._id },
          session,
        );
        await audit(
          access,
          saved,
          { actorId: user._id, action: 'request.confirmed', meta },
          session,
        );
        return saved;
      });
      publish(access, updated);
      return toDto(updated, viewerOf(access, user.id));
    },

    /** Archive or restore. Requests are never hard-deleted (commits may point at them). */
    async archive(
      access: ProjectAccess,
      user: UserDoc,
      key: string,
      input: ArchiveRequestInput,
      meta: RequestMeta,
    ): Promise<RequestDto> {
      if (!can(access.role, 'request.archive'))
        throw forbidden('Only the project manager archives requests.');
      const request = await findRequest(access, key);
      ensureVersion(request, input.version);
      if (Boolean(request.archivedAt) === input.archived)
        return toDto(request, viewerOf(access, user.id));
      const updated = await withTransaction(async (session) => {
        const saved = await saveVersioned(
          request,
          input.version,
          input.archived
            ? { archivedAt: new Date(), archivedBy: user._id }
            : { archivedAt: null, archivedBy: null },
          session,
        );
        await audit(
          access,
          saved,
          {
            actorId: user._id,
            action: input.archived ? 'request.archived' : 'request.restored',
            meta,
          },
          session,
        );
        return saved;
      });
      publish(access, updated);
      return toDto(updated, viewerOf(access, user.id));
    },
  };
}

export type RequestService = ReturnType<typeof createRequestService>;
