import {
  REQUEST_PRIORITY_LABELS,
  REQUEST_STATUS_LABELS,
  REQUEST_STATUSES,
  REQUEST_TYPE_LABELS,
  can,
  canReadComment,
  canSeeCode,
  findRequestNumbers,
  formatDateOnly,
  formatINR,
  isTeamRole,
  shortenText,
  type ProjectRole,
} from '@teevrakarya/shared';
import type { Types } from 'mongoose';
import { CodeLink, Repository } from '../models/github.model';
import { Comment, Meeting, WorkRequest, type RequestDoc } from '../models/request.model';
import type { ProjectAccess } from '../services/access';
import { peopleById } from '../services/requests';
import { wordsOf, type Embedder } from './embedder';
import type { VectorSearch } from './vector-search';

/**
 * What one person may see, as data for the assistant. Everything the AI provider receives goes
 * through here, so an answer can never contain what the person could not open themselves:
 * clients get no internal tasks, team-only comments or code; only commercial roles get money.
 */
export interface ViewerScope {
  userId: string;
  role: ProjectRole;
  seesInternal: boolean;
  seesCode: boolean;
  seesCommercial: boolean;
  seesTeamComments: boolean;
  /** Developers limited to some repositories see code from those only. */
  repoScope: Set<string> | null;
}

export function scopeFor(access: ProjectAccess, userId: string): ViewerScope {
  const repoIds = access.role === 'developer' ? (access.membership?.repoIds ?? []) : [];
  return {
    userId,
    role: access.role,
    seesInternal: isTeamRole(access.role),
    seesCode: canSeeCode(access.role),
    seesCommercial: can(access.role, 'commercial.view'),
    seesTeamComments: canReadComment(access.role, 'team'),
    repoScope: repoIds.length ? new Set(repoIds.map(String)) : null,
  };
}

/** The base filter for requests this person may see. */
export function visibleRequestsFilter(projectId: Types.ObjectId, scope: ViewerScope) {
  return { projectId, archivedAt: null, ...(scope.seesInternal ? {} : { internal: false }) };
}

export interface RequestFact {
  key: string;
  title: string;
  text: string;
}

/** Compact, readable lines per request, with only the fields this person may see. */
export async function requestFacts(
  requests: RequestDoc[],
  scope: ViewerScope,
): Promise<RequestFact[]> {
  // Defence in depth: callers already filter, but an internal task never passes for a client.
  const visible = requests.filter((request) => scope.seesInternal || !request.internal);
  if (visible.length === 0) return [];
  const ids = visible.map((request) => request._id);
  const meetingIds = visible.flatMap((request) => (request.meetingId ? [request.meetingId] : []));
  const [meetings, comments, links] = await Promise.all([
    meetingIds.length ? Meeting.find({ _id: { $in: meetingIds } }) : Promise.resolve([]),
    Comment.find({
      requestId: { $in: ids },
      deletedAt: null,
      ...(scope.seesTeamComments ? {} : { visibility: 'shared' }),
    })
      .sort({ createdAt: -1 })
      .limit(ids.length * 4),
    CodeLink.find({ requestId: { $in: ids }, state: { $nin: ['dismissed', 'suggested'] } })
      .sort({ occurredAt: -1 })
      .limit(ids.length * 6),
  ]);
  const repos = scope.seesCode
    ? await Repository.find({ _id: { $in: [...new Set(links.map((link) => link.repositoryId))] } })
    : [];
  const people = await peopleById([
    ...visible.flatMap((request) => request.assigneeIds),
    ...comments.map((comment) => comment.authorId),
  ]);
  const meetingById = new Map(meetings.map((meeting) => [meeting.id, meeting]));
  const repoById = new Map(repos.map((repo) => [repo.id, repo]));

  return visible.map((request) => {
    const lines = [
      [
        request.key,
        request.title,
        REQUEST_STATUS_LABELS[request.status],
        REQUEST_TYPE_LABELS[request.type],
        `priority ${REQUEST_PRIORITY_LABELS[request.priority].toLowerCase()}`,
        ...(scope.seesInternal && request.internal ? ['team-only task'] : []),
      ].join(' | '),
    ];
    const assignees = request.assigneeIds.map((id) => people.get(id.toString())?.name ?? 'someone');
    const meeting = request.meetingId ? meetingById.get(request.meetingId.toString()) : undefined;
    const details = [
      assignees.length ? `assigned to ${assignees.join(', ')}` : 'not assigned',
      request.dueDate ? `due ${formatDateOnly(request.dueDate)}` : null,
      meeting ? `meeting "${meeting.title}" (${formatDateOnly(meeting.date)})` : null,
      request.reopenCount ? `reopened ${request.reopenCount} time(s)` : null,
    ].filter(Boolean);
    lines.push(details.join('; '));
    if (request.doneWhen.length)
      lines.push(`Done when: ${request.doneWhen.slice(0, 4).join('; ')}`);
    if (request.description)
      lines.push(`Details: ${shortenText(request.description.replace(/\s+/g, ' '), 300)}`);
    if (scope.seesCommercial && (request.isPaidChange || request.estimate)) {
      const estimate = request.estimate
        ? [
            request.estimate.hours !== null ? `${request.estimate.hours} h` : null,
            request.estimate.amountInr !== null ? formatINR(request.estimate.amountInr) : null,
          ]
            .filter(Boolean)
            .join(', ')
        : null;
      lines.push(
        `Commercial: ${request.isPaidChange ? 'paid change' : 'in scope'}${estimate ? `, estimate ${estimate}` : ''}`,
      );
    }
    const requestLinks = links.filter((link) => link.requestId.equals(request._id));
    if (scope.seesCode) {
      const code = requestLinks
        .filter((link) => !scope.repoScope || scope.repoScope.has(link.repositoryId.toString()))
        .slice(0, 4)
        .map((link) => {
          const repo = repoById.get(link.repositoryId.toString())?.label ?? 'repository';
          return link.kind === 'commit'
            ? `commit "${shortenText(link.title, 80)}" in ${repo}${link.state === 'removed' ? ' (removed)' : ''}`
            : `pull request #${link.ref} "${shortenText(link.title, 80)}" in ${repo} (${link.state})`;
        });
      if (code.length) lines.push(`Code: ${code.join('; ')}`);
    } else if (requestLinks.length) {
      const commits = requestLinks.filter((link) => link.kind === 'commit').length;
      const merged = requestLinks.some(
        (link) => link.kind === 'pull_request' && link.state === 'merged',
      );
      lines.push(`Code progress: ${commits} commit(s) linked${merged ? ', merged' : ''}`);
    }
    const said = comments
      .filter((comment) => comment.requestId.equals(request._id))
      .slice(0, 2)
      .map(
        (comment) =>
          `${people.get(comment.authorId.toString())?.name ?? 'Someone'}${comment.visibility === 'team' ? ' (team only)' : ''}: "${shortenText(comment.body.replace(/\s+/g, ' '), 200)}"`,
      );
    if (said.length) lines.push(`Recent comments: ${said.join(' / ')}`);
    return { key: request.key, title: request.title, text: lines.join('\n') };
  });
}

/** Counts per column, of visible requests only. */
export async function projectSnapshot(
  projectId: Types.ObjectId,
  scope: ViewerScope,
): Promise<string> {
  const rows = await WorkRequest.aggregate<{ _id: string; count: number }>([
    { $match: visibleRequestsFilter(projectId, scope) },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]);
  const counts = new Map(rows.map((row) => [row._id, row.count]));
  return REQUEST_STATUSES.map(
    (status) => `${REQUEST_STATUS_LABELS[status]}: ${counts.get(status) ?? 0}`,
  ).join(', ');
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Requests that may answer a question: keys it names, meetings it mentions, the closest by
 * meaning (embeddings) and by words. Only requests this person may see, at most 10.
 */
export async function retrieveRequests(input: {
  project: { _id: Types.ObjectId; keyPrefix: string };
  scope: ViewerScope;
  question: string;
  embedder: Embedder | null;
  vectors: VectorSearch;
}): Promise<RequestDoc[]> {
  const { project, scope, question } = input;
  const base = visibleRequestsFilter(project._id, scope);
  const ordered: string[] = [];
  const add = (ids: string[]) => {
    for (const id of ids) if (!ordered.includes(id)) ordered.push(id);
  };

  const numbers = findRequestNumbers(question, project.keyPrefix);
  if (numbers.length) {
    add(
      (await WorkRequest.find({ ...base, number: { $in: numbers } }).select('_id')).map(
        (r) => r.id,
      ),
    );
  }

  const words = [...new Set(wordsOf(question))].filter((word) => word.length > 2).slice(0, 8);
  if (words.length) {
    const pattern = new RegExp(words.map(escapeRegExp).join('|'), 'i');
    const meetings = await Meeting.find({ projectId: project._id, title: pattern })
      .select('_id')
      .limit(3);
    if (meetings.length) {
      add(
        (
          await WorkRequest.find({ ...base, meetingId: { $in: meetings.map((m) => m._id) } })
            .select('_id')
            .limit(10)
        ).map((r) => r.id),
      );
    }
  }

  if (input.embedder) {
    const [vector] = await input.embedder.embed([question]);
    if (vector) {
      const hits = await input.vectors.nearestRequests({
        projectId: project._id,
        vector,
        model: input.embedder.model,
        limit: 8,
        includeInternal: scope.seesInternal,
      });
      add(hits.filter((hit) => hit.score > 0.1).map((hit) => hit.id));
    }
  }

  if (words.length) {
    const pattern = new RegExp(words.map(escapeRegExp).join('|'), 'i');
    add(
      (
        await WorkRequest.find({ ...base, $or: [{ title: pattern }, { description: pattern }] })
          .select('_id')
          .sort({ updatedAt: -1 })
          .limit(8)
      ).map((r) => r.id),
    );
  }

  if (ordered.length === 0) {
    // Nothing matched: the most recently changed work gives the model something to go on.
    add(
      (await WorkRequest.find(base).select('_id').sort({ updatedAt: -1 }).limit(6)).map(
        (r) => r.id,
      ),
    );
  }
  const ids = ordered.slice(0, 10);
  const requests = await WorkRequest.find({ ...base, _id: { $in: ids } });
  return ids.flatMap((id) => requests.filter((request) => request.id === id));
}
