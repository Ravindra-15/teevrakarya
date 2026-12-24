import {
  can,
  canSeeCode,
  formatDateOnly,
  isTeamRole,
  todayInTimeZone,
  type FeatureMapDto,
  type MapLink,
  type MapNode,
  type MeetingProgressDto,
  type PortalRequestRef,
  type ProgressCounts,
  type ProjectProgressDto,
} from '@teevrakarya/shared';
import type { Types } from 'mongoose';
import { roleSections } from '../assistant/reports';
import { CodeLink, Commit, Repository } from '../models/github.model';
import { ReleaseNote } from '../models/portal.model';
import { Meeting, WorkRequest, type RequestDoc } from '../models/request.model';
import type { UserDoc } from '../models/user.model';
import type { ProjectAccess } from './access';

const WORKING = new Set(['approved', 'in_progress', 'in_review']);
const ATTENTION_LIMIT = 8;
const MAP_LIMITS = { requests: 300, commits: 400, files: 150 };

function emptyCounts(): ProgressCounts {
  return { total: 0, requested: 0, working: 0, done: 0, accepted: 0 };
}

function count(counts: ProgressCounts, request: RequestDoc) {
  counts.total += 1;
  if (request.status === 'requested') counts.requested += 1;
  else if (WORKING.has(request.status)) counts.working += 1;
  else if (request.status === 'done') counts.done += 1;
  else counts.accepted += 1;
}

const ref = (request: RequestDoc): PortalRequestRef => ({
  key: request.key,
  title: request.title,
  status: request.status,
  dueDate: request.dueDate,
});

/** Requests this person may see: clients never get internal tasks, not even as counts. */
function visible(access: ProjectAccess) {
  return {
    projectId: access.project._id,
    archivedAt: null,
    ...(isTeamRole(access.role) ? {} : { internal: false }),
  };
}

/** Developers limited to some repositories see only those on the map. */
function repoScope(access: ProjectAccess): Set<string> | null {
  if (access.role !== 'developer') return null;
  const ids = access.membership?.repoIds ?? [];
  return ids.length ? new Set(ids.map(String)) : null;
}

/**
 * The client portal and the feature map: progress per meeting, what waits for each person, and
 * requests connected to the code that delivered them. Everything is filtered by role here.
 */
export function createPortalService() {
  return {
    async progress(access: ProjectAccess, user: UserDoc): Promise<ProjectProgressDto> {
      const requests = await WorkRequest.find(visible(access)).limit(5_000);
      const overall = emptyCounts();
      const byMeeting = new Map<string, ProgressCounts>();
      for (const request of requests) {
        count(overall, request);
        const key = request.meetingId?.toString() ?? '';
        if (!byMeeting.has(key)) byMeeting.set(key, emptyCounts());
        const counts = byMeeting.get(key);
        if (counts) count(counts, request);
      }
      const meetingDocs = await Meeting.find({
        projectId: access.project._id,
        _id: { $in: [...byMeeting.keys()].filter(Boolean) },
      });
      const meetings: MeetingProgressDto[] = meetingDocs
        .map((meeting) => ({
          id: meeting.id,
          title: meeting.title,
          date: meeting.date,
          ...(byMeeting.get(meeting.id) ?? emptyCounts()),
        }))
        .sort((a, b) => b.date.localeCompare(a.date));
      const loose = byMeeting.get('');
      if (loose) meetings.push({ id: null, title: 'Not from a meeting', date: null, ...loose });

      const today = todayInTimeZone(user.timezone);
      const open = requests.filter((request) => request.status !== 'client_accepted');
      const groups = [
        ...roleSections(open, { userId: user.id, role: access.role }),
        {
          title: 'Overdue',
          requests: open.filter(
            (request) =>
              request.status !== 'done' && request.dueDate !== null && request.dueDate < today,
          ),
        },
      ];
      const used = new Set<string>();
      const attention = groups.flatMap((group) => {
        const items = group.requests
          .filter((request) => !used.has(request.id))
          .sort((a, b) => a.number - b.number)
          .slice(0, ATTENTION_LIMIT);
        items.forEach((request) => used.add(request.id));
        if (items.length === 0) return [];
        return [
          {
            title: group.title,
            description:
              group.title === 'Overdue'
                ? `Past their due date (today is ${formatDateOnly(today)}).`
                : 'Open one to act on it.',
            requests: items.map(ref),
          },
        ];
      });

      const latest = await ReleaseNote.findOne({
        projectId: access.project._id,
        status: 'published',
      }).sort({ publishedAt: -1 });

      const result: ProjectProgressDto = {
        overall,
        meetings,
        attention,
        latestRelease: latest?.publishedAt
          ? { id: latest.id, title: latest.title, publishedAt: latest.publishedAt.toISOString() }
          : null,
      };
      // Money only for the project manager and the client owner.
      if (can(access.role, 'commercial.view')) {
        const paid = requests.filter((request) => request.isPaidChange);
        result.commercial = {
          paidChanges: paid.length,
          estimatedHours: paid.reduce((sum, request) => sum + (request.estimate?.hours ?? 0), 0),
          estimatedInr: paid.reduce((sum, request) => sum + (request.estimate?.amountInr ?? 0), 0),
        };
      }
      return result;
    },

    /**
     * Requests, repositories, commits and files as a graph. The team sees the code; clients get
     * requests and repositories only (which repository holds work for which request).
     */
    async map(access: ProjectAccess): Promise<FeatureMapDto> {
      const withCode = canSeeCode(access.role);
      const allowedRepos = repoScope(access);
      let truncated = false;

      const requests = await WorkRequest.find(visible(access))
        .sort({ number: -1 })
        .limit(MAP_LIMITS.requests + 1);
      if (requests.length > MAP_LIMITS.requests) {
        truncated = true;
        requests.pop();
      }
      const repos = (
        await Repository.find({ projectId: access.project._id, disconnectedAt: null })
      ).filter((repo) => !allowedRepos || allowedRepos.has(repo.id));
      const repoIds = new Set(repos.map((repo) => repo.id));
      const requestById = new Map(requests.map((request) => [request.id, request]));

      const links = await CodeLink.find({
        projectId: access.project._id,
        requestId: { $in: requests.map((request) => request._id) },
        state: { $in: ['linked', 'open', 'merged'] },
      })
        .sort({ occurredAt: -1 })
        .limit(5_000);
      const inRepo = links.filter((link) => repoIds.has(link.repositoryId.toString()));

      const nodes: MapNode[] = [
        ...requests.map((request) => ({
          id: `r:${request.id}`,
          kind: 'request' as const,
          label: request.title,
          key: request.key,
          status: request.status,
        })),
        ...repos.map((repo) => ({ id: `p:${repo.id}`, kind: 'repo' as const, label: repo.label })),
      ];
      const edges = new Map<string, MapLink>();
      const addEdge = (source: string, target: string) => {
        edges.set(`${source}>${target}`, { source, target });
      };

      if (!withCode) {
        for (const link of inRepo) {
          if (requestById.has(link.requestId.toString())) {
            addEdge(`r:${link.requestId.toString()}`, `p:${link.repositoryId.toString()}`);
          }
        }
        return { nodes, links: [...edges.values()], detail: 'summary', truncated };
      }

      // Team: commits between their request and repository, files around the commits.
      const commitLinks = inRepo.filter((link) => link.kind === 'commit');
      const commitKeys = new Map<string, { repositoryId: Types.ObjectId; sha: string }>();
      for (const link of commitLinks) {
        const id = `c:${link.repositoryId.toString()}:${link.ref}`;
        if (!commitKeys.has(id)) {
          if (commitKeys.size >= MAP_LIMITS.commits) {
            truncated = true;
            continue;
          }
          commitKeys.set(id, { repositoryId: link.repositoryId, sha: link.ref });
          nodes.push({
            id,
            kind: 'commit',
            label: link.title || link.ref.slice(0, 7),
            repoId: link.repositoryId.toString(),
          });
          addEdge(id, `p:${link.repositoryId.toString()}`);
        }
        addEdge(`r:${link.requestId.toString()}`, id);
      }
      // Pull requests link a request straight to its repository.
      for (const link of inRepo.filter((item) => item.kind === 'pull_request')) {
        addEdge(`r:${link.requestId.toString()}`, `p:${link.repositoryId.toString()}`);
      }

      const commits = commitKeys.size
        ? await Commit.find({
            $or: [...commitKeys.values()].map((key) => ({
              repositoryId: key.repositoryId,
              sha: key.sha,
            })),
          }).select('repositoryId sha files')
        : [];
      const touches = new Map<string, { repoId: string; path: string; commits: string[] }>();
      for (const commit of commits) {
        const repoId = commit.repositoryId.toString();
        for (const path of commit.files.slice(0, 30)) {
          const id = `f:${repoId}:${path}`;
          const entry = touches.get(id) ?? { repoId, path, commits: [] };
          entry.commits.push(`c:${repoId}:${commit.sha}`);
          touches.set(id, entry);
        }
      }
      const files = [...touches.entries()].sort(
        (a, b) => b[1].commits.length - a[1].commits.length,
      );
      if (files.length > MAP_LIMITS.files) truncated = true;
      for (const [id, file] of files.slice(0, MAP_LIMITS.files)) {
        nodes.push({ id, kind: 'file', label: file.path, repoId: file.repoId });
        for (const commitId of file.commits) addEdge(commitId, id);
      }
      return { nodes, links: [...edges.values()], detail: 'code', truncated };
    },
  };
}

export type PortalService = ReturnType<typeof createPortalService>;
