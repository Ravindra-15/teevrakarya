import {
  findRequestNumbers,
  shortSha,
  type CodeLinkKind,
  type CodeLinkSource,
  type CodeLinkState,
} from '@teevrakarya/shared';
import type { Logger } from 'pino';
import { isDuplicateKeyError } from '../lib/errors';
import {
  CodeLink,
  Commit,
  GithubInstallation,
  PullRequest,
  Repository,
  WebhookDelivery,
  type CodeLinkDoc,
  type RepositoryDoc,
} from '../models/github.model';
import { Project, type ProjectDoc } from '../models/project.model';
import { WorkRequest, type RequestDoc } from '../models/request.model';
import type { JobQueue } from '../queue/types';
import type { Realtime } from '../realtime/types';
import { recordAudit } from '../services/audit';
import {
  notifyInApp,
  projectRoleHolders,
  type NotificationService,
} from '../services/notifications';
import type { AuditVia } from '../services/types';
import { createCodeAutomation } from './automation';
import type { CommitInfo, GitHubGateway, PullInfo } from './gateway';
import {
  installationPayloadSchema,
  installationReposPayloadSchema,
  pullRequestPayloadSchema,
  pushPayloadSchema,
  repositoryPayloadSchema,
} from './payloads';

export interface JobAttempt {
  attempt: number;
  maxAttempts: number;
}

interface Run {
  repo: RepositoryDoc;
  project: ProjectDoc;
  /** live: a webhook; import: first connect (links only, no moves); catch_up: missed events. */
  mode: 'live' | 'import' | 'catch_up';
  via: AuditVia;
  touched: Map<string, RequestDoc>;
  newLinks: number;
  /** Commits that mention no request, for AI matching after the run. */
  unlinked: string[];
}

interface LinkData {
  kind: CodeLinkKind;
  ref: string;
  state: CodeLinkState;
  source: CodeLinkSource;
  title: string;
  url: string;
  author: string | null;
  occurredAt: Date;
  baseBranch: string | null;
}

const firstLine = (text: string) => (text.split('\n')[0] ?? '').trim().slice(0, 500);

function validDate(value: string | null | undefined): Date {
  const date = value ? new Date(value) : new Date(Number.NaN);
  return Number.isNaN(date.getTime()) ? new Date() : date;
}

/** Pull request states that a newer event may replace at the same `updated_at` second. */
const REPLACEABLE_AT_SAME_TIME: Record<PullInfo['state'], PullInfo['state'][]> = {
  open: ['open'],
  closed: ['open', 'closed'],
  merged: ['open', 'closed', 'merged'],
};

const TRANSITIONS: Partial<Record<CodeLinkState, string>> = {
  merged: 'code.pr_merged',
  closed: 'code.pr_closed',
  open: 'code.pr_reopened',
  removed: 'code.removed',
  linked: 'code.restored',
};

/**
 * Turns GitHub activity into links and moves: webhook deliveries, the first-connect import and
 * catch-up after downtime. Every step is safe to repeat (unique keys, idempotent updates).
 */
export function createCodeProcessor(deps: {
  gateway: GitHubGateway | null;
  realtime: Realtime;
  logger: Logger;
  notifications: NotificationService;
  /** github.com (or GitHub Enterprise): links to commits and pull requests are built from it. */
  webUrl: string;
  /** When given, commits that mention no request are queued for AI matching (Phase 6). */
  queue?: JobQueue;
}) {
  const { gateway, realtime, logger } = deps;
  const web = deps.webUrl.replace(/\/$/, '');
  const automation = createCodeAutomation(deps);
  const commitUrl = (repo: RepositoryDoc, sha: string) => `${web}/${repo.fullName}/commit/${sha}`;
  const pullUrl = (repo: RepositoryDoc, number: number) => `${web}/${repo.fullName}/pull/${number}`;

  /**
   * One repository's work runs one piece at a time in this process. Jobs run in parallel, and two
   * deliveries for the same pull request must not interleave their writes.
   */
  const lines = new Map<string, Promise<void>>();
  async function inLine(repositoryId: string, work: () => Promise<void>): Promise<void> {
    const current = (lines.get(repositoryId) ?? Promise.resolve()).then(work);
    const settled = current.catch(() => undefined);
    lines.set(repositoryId, settled);
    try {
      await current;
    } finally {
      if (lines.get(repositoryId) === settled) lines.delete(repositoryId);
    }
  }

  /** The repository as it is now (it may have changed or been disconnected while waiting). */
  const freshRepo = (repo: RepositoryDoc) =>
    Repository.findOne({ _id: repo._id, disconnectedAt: null });

  function publishRepos(projectId: string) {
    realtime.toProject(projectId, 'team', 'repos.changed', { projectId });
  }

  async function startRun(repo: RepositoryDoc, mode: Run['mode']): Promise<Run | null> {
    const project = await Project.findById(repo.projectId);
    if (!project || project.archivedAt) return null;
    return {
      repo,
      project,
      mode,
      via: mode === 'live' ? 'webhook' : 'system',
      touched: new Map(),
      newLinks: 0,
      unlinked: [],
    };
  }

  function finishRun(run: Run) {
    for (const request of run.touched.values()) automation.publishRequest(request);
    // History imported on connect is not matched: only new work gets suggestions.
    if (deps.queue && run.mode !== 'import' && run.unlinked.length) {
      const shas = [...new Set(run.unlinked)].slice(0, 100);
      deps.queue
        .enqueue('ai.match_commits', { repositoryId: run.repo.id, shas })
        .catch((error: unknown) => logger.warn({ err: error }, 'Could not queue commit matching'));
    }
  }

  async function auditLink(run: Run, request: RequestDoc, link: CodeLinkDoc, action: string) {
    await recordAudit({
      actorId: null,
      action,
      targetType: 'request',
      targetId: request._id,
      targetLabel: request.key,
      projectId: run.project._id,
      workspaceId: run.project.workspaceId,
      teamOnly: true,
      after: {
        repository: run.repo.label,
        kind: link.kind,
        ref: link.kind === 'commit' ? shortSha(link.ref) : `#${link.ref}`,
        state: link.state,
      },
      meta: { ip: null, userAgent: null, via: run.via },
    });
  }

  /** Links one commit or pull request to a request. Dismissed links stay dismissed. */
  async function link(run: Run, request: RequestDoc, data: LinkData) {
    const existing = await CodeLink.findOne({
      requestId: request._id,
      repositoryId: run.repo._id,
      kind: data.kind,
      ref: data.ref,
    });
    if (existing) {
      if (existing.state === 'dismissed') return null;
      const before = existing.state;
      if (
        before !== data.state ||
        existing.title !== data.title ||
        existing.baseBranch !== data.baseBranch
      ) {
        existing.set({ state: data.state, title: data.title, baseBranch: data.baseBranch });
        await existing.save();
        run.touched.set(request.id, request);
        const action = TRANSITIONS[data.state];
        if (before !== data.state && action) await auditLink(run, request, existing, action);
      }
      return { link: existing, created: false };
    }
    try {
      const created = await CodeLink.create({
        projectId: run.project._id,
        requestId: request._id,
        repositoryId: run.repo._id,
        ...data,
        linkedBy: null,
      });
      run.newLinks += 1;
      run.touched.set(request.id, request);
      await auditLink(run, request, created, 'code.linked');
      return { link: created, created: true };
    } catch (error) {
      if (isDuplicateKeyError(error)) return null;
      throw error;
    }
  }

  async function requestsFor(run: Run, numbers: number[]): Promise<RequestDoc[]> {
    if (numbers.length === 0) return [];
    return WorkRequest.find({ projectId: run.project._id, number: { $in: numbers } });
  }

  async function ingestCommits(run: Run, commits: CommitInfo[], branch: string | null) {
    for (const commit of commits) {
      const numbers = findRequestNumbers(commit.message, run.project.keyPrefix);
      if (numbers.length === 0 && branch) run.unlinked.push(commit.sha);
      const committedAt = validDate(commit.committedAt);
      await Commit.updateOne(
        { repositoryId: run.repo._id, sha: commit.sha },
        {
          $setOnInsert: {
            projectId: run.project._id,
            sha: commit.sha,
            committedAt,
            url: commitUrl(run.repo, commit.sha),
          },
          $set: {
            message: commit.message.slice(0, 2_000),
            authorName: commit.authorName?.slice(0, 200) ?? null,
            authorLogin: commit.authorLogin?.slice(0, 100) ?? null,
            requestNumbers: numbers,
            ...(branch ? { removedAt: null } : {}),
            ...(commit.files ? { files: commit.files.slice(0, 100) } : {}),
          },
          ...(branch ? { $addToSet: { branches: branch } } : {}),
        },
        { upsert: true },
      );
      for (const request of await requestsFor(run, numbers)) {
        const result = await link(run, request, {
          kind: 'commit',
          ref: commit.sha,
          state: 'linked',
          source: 'commit_message',
          title: firstLine(commit.message),
          url: commitUrl(run.repo, commit.sha),
          author: commit.authorLogin ?? commit.authorName,
          occurredAt: committedAt,
          baseBranch: null,
        });
        if (result?.created && run.mode !== 'import') {
          await automation.automate(request, 'commit', run.via);
        }
      }
    }
  }

  async function ingestPull(run: Run, pull: PullInfo) {
    const prefix = run.project.keyPrefix;
    const fromText = findRequestNumbers(`${pull.title}\n${pull.body.slice(0, 5_000)}`, prefix);
    const fromBranch = findRequestNumbers(pull.headBranch, prefix).filter(
      (number) => !fromText.includes(number),
    );
    const ref = String(pull.number);
    const occurredAt = validDate(pull.mergedAt ?? pull.closedAt ?? pull.updatedAt);
    const updatedAt = validDate(pull.updatedAt);
    // GitHub may deliver events out of order and jobs run in parallel, so news older than what is
    // stored is ignored. Within the same second the later state wins (open, closed, merged), and a
    // merge is final. When the filter misses an existing pull request, the upsert hits the unique
    // index: that duplicate-key error means "already newer".
    try {
      await PullRequest.updateOne(
        {
          repositoryId: run.repo._id,
          number: pull.number,
          ...(pull.state === 'merged' ? {} : { state: { $ne: 'merged' } }),
          $or: [
            { githubUpdatedAt: null },
            { githubUpdatedAt: { $lt: updatedAt } },
            { githubUpdatedAt: updatedAt, state: { $in: REPLACEABLE_AT_SAME_TIME[pull.state] } },
          ],
        },
        {
          $setOnInsert: {
            projectId: run.project._id,
            number: pull.number,
            url: pullUrl(run.repo, pull.number),
          },
          $set: {
            title: pull.title.slice(0, 500),
            state: pull.state,
            draft: pull.draft,
            baseBranch: pull.baseBranch,
            headBranch: pull.headBranch,
            authorLogin: pull.authorLogin,
            requestNumbers: [...fromText, ...fromBranch],
            mergedAt: pull.mergedAt ? validDate(pull.mergedAt) : null,
            closedAt: pull.closedAt ? validDate(pull.closedAt) : null,
            githubUpdatedAt: updatedAt,
          },
        },
        { upsert: true },
      );
    } catch (error) {
      if (isDuplicateKeyError(error)) return;
      throw error;
    }
    const data = (source: CodeLinkSource): LinkData => ({
      kind: 'pull_request',
      ref,
      state: pull.state,
      source,
      title: pull.title.slice(0, 500),
      url: pullUrl(run.repo, pull.number),
      author: pull.authorLogin,
      occurredAt,
      baseBranch: pull.baseBranch,
    });
    for (const request of await requestsFor(run, [...fromText, ...fromBranch])) {
      await link(run, request, data(fromText.includes(request.number) ? 'pull_request' : 'branch'));
    }
    // Links made by hand follow the pull request too.
    const others = await CodeLink.find({
      repositoryId: run.repo._id,
      kind: 'pull_request',
      ref,
      state: { $nin: ['dismissed', 'suggested'] },
    });
    for (const other of others) {
      if (other.state === pull.state && other.baseBranch === pull.baseBranch) continue;
      const request = await WorkRequest.findById(other.requestId);
      if (request) await link(run, request, { ...data(other.source), source: other.source });
    }
    if (run.mode === 'import') return;
    const linked = await CodeLink.find({
      repositoryId: run.repo._id,
      kind: 'pull_request',
      ref,
      state: { $nin: ['dismissed', 'suggested'] },
    }).select('requestId');
    const requests = await WorkRequest.find({ _id: { $in: linked.map((item) => item.requestId) } });
    for (const request of requests) {
      if (pull.state === 'open' && !pull.draft) {
        await automation.automate(request, 'pull_request_open', run.via);
      } else if (pull.state === 'merged' && pull.baseBranch === run.repo.doneBranch) {
        await automation.automate(request, 'merged', run.via);
      }
    }
  }

  /** Commits a force-push threw away: marked removed, cards left where they are, leads told. */
  async function handleForcePush(run: Run, branch: string, before: string, after: string) {
    if (!gateway || /^0+$/.test(before)) return;
    const shas = await gateway.commitsRemovedByForcePush(
      run.repo.installationId,
      run.repo.fullName,
      before,
      after,
    );
    if (shas.length === 0) return;
    await Commit.updateMany(
      { repositoryId: run.repo._id, sha: { $in: shas } },
      { $pull: { branches: branch } },
    );
    const orphaned = await Commit.find({
      repositoryId: run.repo._id,
      sha: { $in: shas },
      branches: { $size: 0 },
      removedAt: null,
    }).select('sha');
    if (orphaned.length === 0) return;
    const orphanedShas = orphaned.map((commit) => commit.sha);
    await Commit.updateMany(
      { repositoryId: run.repo._id, sha: { $in: orphanedShas } },
      { $set: { removedAt: new Date() } },
    );
    const links = await CodeLink.find({
      repositoryId: run.repo._id,
      kind: 'commit',
      ref: { $in: orphanedShas },
      state: 'linked',
    });
    if (links.length === 0) return;
    const keys = new Set<string>();
    for (const item of links) {
      const request = await WorkRequest.findById(item.requestId);
      if (!request) continue;
      item.state = 'removed';
      await item.save();
      keys.add(request.key);
      run.touched.set(request.id, request);
      await auditLink(run, request, item, 'code.removed');
    }
    const leads = await projectRoleHolders(run.project, ['project_manager', 'tech_lead']);
    await notifyInApp(realtime, {
      project: run.project,
      userIds: leads,
      type: 'code.force_push',
      title: `A force-push on ${run.repo.label} removed ${links.length} linked ${links.length === 1 ? 'commit' : 'commits'}`,
      body: `${[...keys].join(', ')} on ${branch}. The cards were not moved back: check whether the work is still there.`,
      url: `/app/projects/${run.project.id}/code`,
    });
  }

  async function activeRepos(githubRepoId: number, installationId: number | undefined) {
    if (installationId === undefined) return [];
    return Repository.find({ githubRepoId, installationId, disconnectedAt: null });
  }

  /** Keeps up with renames and transfers (repositories are matched by GitHub's numeric id). */
  async function syncRepoMeta(
    repo: RepositoryDoc,
    payload: { full_name: string; default_branch?: string; private?: boolean },
  ) {
    const set: Record<string, unknown> = {};
    if (payload.full_name !== repo.fullName) {
      set.fullName = payload.full_name;
      set.htmlUrl = `${web}/${payload.full_name}`;
    }
    if (payload.default_branch && payload.default_branch !== repo.defaultBranch) {
      set.defaultBranch = payload.default_branch;
    }
    if (payload.private !== undefined && payload.private !== repo.private)
      set.private = payload.private;
    if (Object.keys(set).length === 0) return;
    repo.set(set);
    await repo.save();
    publishRepos(repo.projectId.toString());
  }

  async function disconnect(filter: Record<string, unknown>, reason: string) {
    const repos = await Repository.find({ ...filter, disconnectedAt: null });
    for (const repo of repos) {
      repo.set({ disconnectedAt: new Date(), disconnectReason: reason });
      await repo.save();
      await recordAudit({
        actorId: null,
        action: 'repo.disconnected',
        targetType: 'repository',
        targetId: repo._id,
        targetLabel: repo.label,
        projectId: repo.projectId,
        workspaceId: repo.workspaceId,
        teamOnly: true,
        after: { reason },
        meta: { ip: null, userAgent: null, via: 'webhook' },
      });
      publishRepos(repo.projectId.toString());
    }
  }

  async function handle(event: string, payload: unknown) {
    switch (event) {
      case 'push': {
        const data = pushPayloadSchema.parse(payload);
        if (data.deleted || !data.ref.startsWith('refs/heads/')) return;
        const branch = data.ref.slice('refs/heads/'.length);
        for (const found of await activeRepos(data.repository.id, data.installation?.id)) {
          await inLine(found.id, async () => {
            const repo = await freshRepo(found);
            if (!repo) return;
            await syncRepoMeta(repo, data.repository);
            const run = await startRun(repo, 'live');
            if (!run) return;
            if (data.forced) await handleForcePush(run, branch, data.before, data.after);
            await ingestCommits(
              run,
              data.commits.map((commit) => ({
                sha: commit.id,
                message: commit.message,
                authorName: commit.author?.name ?? null,
                authorLogin: commit.author?.username ?? null,
                committedAt: commit.timestamp,
                files: [
                  ...(commit.added ?? []),
                  ...(commit.modified ?? []),
                  ...(commit.removed ?? []),
                ].slice(0, 100),
              })),
              branch,
            );
            await Repository.updateOne(
              { _id: repo._id },
              {
                $set: {
                  lastEventAt: new Date(),
                  ...(branch === repo.doneBranch ? { lastSeenCommitSha: data.after } : {}),
                },
              },
            );
            finishRun(run);
            publishRepos(repo.projectId.toString());
          });
        }
        return;
      }
      case 'pull_request': {
        const data = pullRequestPayloadSchema.parse(payload);
        const raw = data.pull_request;
        const pull: PullInfo = {
          number: raw.number,
          title: raw.title,
          body: raw.body ?? '',
          state: raw.merged || raw.merged_at ? 'merged' : raw.state,
          draft: raw.draft ?? false,
          baseBranch: raw.base.ref,
          headBranch: raw.head.ref,
          authorLogin: raw.user?.login ?? null,
          mergedAt: raw.merged_at ?? null,
          closedAt: raw.closed_at ?? null,
          updatedAt: raw.updated_at,
        };
        for (const found of await activeRepos(data.repository.id, data.installation?.id)) {
          await inLine(found.id, async () => {
            const repo = await freshRepo(found);
            if (!repo) return;
            await syncRepoMeta(repo, data.repository);
            const run = await startRun(repo, 'live');
            if (!run) return;
            await ingestPull(run, pull);
            await Repository.updateOne({ _id: repo._id }, { $set: { lastEventAt: new Date() } });
            finishRun(run);
          });
        }
        return;
      }
      case 'installation': {
        const data = installationPayloadSchema.parse(payload);
        const installationId = data.installation.id;
        if (data.action === 'deleted') {
          await GithubInstallation.updateMany(
            { installationId },
            { $set: { deletedAt: new Date() } },
          );
          await disconnect({ installationId }, 'The GitHub app was uninstalled');
        } else if (data.action === 'suspend') {
          await GithubInstallation.updateMany(
            { installationId },
            { $set: { suspendedAt: new Date() } },
          );
        } else if (data.action === 'unsuspend') {
          await GithubInstallation.updateMany({ installationId }, { $set: { suspendedAt: null } });
        }
        return;
      }
      case 'installation_repositories': {
        const data = installationReposPayloadSchema.parse(payload);
        if (data.action !== 'removed' || data.repositories_removed.length === 0) return;
        await disconnect(
          {
            installationId: data.installation.id,
            githubRepoId: { $in: data.repositories_removed.map((repo) => repo.id) },
          },
          'The repository was removed from the GitHub app',
        );
        return;
      }
      case 'repository': {
        const data = repositoryPayloadSchema.parse(payload);
        if (data.action === 'deleted') {
          await disconnect(
            { githubRepoId: data.repository.id },
            'The repository was deleted on GitHub',
          );
          return;
        }
        for (const repo of await activeRepos(data.repository.id, data.installation?.id)) {
          await syncRepoMeta(repo, data.repository);
        }
        return;
      }
      default:
        return;
    }
  }

  return {
    automation,

    /** The github.webhook job. A failed delivery is retried; on the last attempt it is marked failed. */
    async processDelivery(deliveryId: string, meta: JobAttempt): Promise<void> {
      const delivery = await WebhookDelivery.findOne({ deliveryId });
      if (!delivery || delivery.status !== 'queued') return;
      try {
        await handle(delivery.event, delivery.payload);
        // The payload may hold commit authors' details: keep only the record of the delivery.
        await WebhookDelivery.updateOne(
          { _id: delivery._id },
          { $set: { status: 'processed', processedAt: new Date(), payload: null } },
        );
      } catch (error) {
        if (meta.attempt < meta.maxAttempts) throw error;
        logger.error({ err: error, deliveryId }, 'GitHub delivery could not be processed');
        await WebhookDelivery.updateOne(
          { _id: delivery._id },
          {
            $set: {
              status: 'failed',
              processedAt: new Date(),
              error: error instanceof Error ? error.message.slice(0, 300) : 'Unknown error',
            },
          },
        );
      }
    },

    /** The github.import job: recent history on first connect. Links only; cards stay put. */
    importRepository(repositoryId: string, meta: JobAttempt): Promise<void> {
      return inLine(repositoryId, async () => {
        const repo = await Repository.findById(repositoryId);
        if (!repo || repo.disconnectedAt) return;
        if (!gateway) {
          await Repository.updateOne({ _id: repo._id }, { $set: { importStatus: 'failed' } });
          return;
        }
        const run = await startRun(repo, 'import');
        if (!run) return;
        await Repository.updateOne({ _id: repo._id }, { $set: { importStatus: 'running' } });
        publishRepos(repo.projectId.toString());
        try {
          const commits = await gateway.listCommits(
            repo.installationId,
            repo.fullName,
            repo.doneBranch,
            {
              limit: 100,
            },
          );
          await ingestCommits(run, [...commits].reverse(), repo.doneBranch);
          const pulls = await gateway.listPulls(repo.installationId, repo.fullName, { limit: 50 });
          for (const pull of [...pulls].reverse()) await ingestPull(run, pull);
          await Repository.updateOne(
            { _id: repo._id },
            {
              $set: {
                importStatus: 'done',
                importedAt: new Date(),
                lastSeenCommitSha: commits[0]?.sha ?? repo.lastSeenCommitSha,
                lastEventAt: new Date(),
                importSummary: {
                  commits: commits.length,
                  pullRequests: pulls.length,
                  linked: run.newLinks,
                },
              },
            },
          );
          await recordAudit({
            actorId: null,
            action: 'repo.imported',
            targetType: 'repository',
            targetId: repo._id,
            targetLabel: repo.label,
            projectId: repo.projectId,
            workspaceId: repo.workspaceId,
            teamOnly: true,
            after: { commits: commits.length, pullRequests: pulls.length, linked: run.newLinks },
            meta: { ip: null, userAgent: null, via: 'system' },
          });
        } catch (error) {
          if (meta.attempt < meta.maxAttempts) throw error;
          logger.error({ err: error, repositoryId }, 'Repository import failed');
          await Repository.updateOne({ _id: repo._id }, { $set: { importStatus: 'failed' } });
        } finally {
          finishRun(run);
          publishRepos(repo.projectId.toString());
        }
      });
    },

    /** The github.catch_up job: what happened while Teevrakarya was not listening. */
    catchUpRepository(repositoryId: string, meta: JobAttempt): Promise<void> {
      return inLine(repositoryId, async () => {
        const repo = await Repository.findById(repositoryId);
        if (!repo || repo.disconnectedAt || !gateway) return;
        const run = await startRun(repo, 'catch_up');
        if (!run) return;
        try {
          const commits = await gateway.listCommits(
            repo.installationId,
            repo.fullName,
            repo.doneBranch,
            {
              limit: 300,
              stopAtSha: repo.lastSeenCommitSha,
            },
          );
          await ingestCommits(run, [...commits].reverse(), repo.doneBranch);
          const pulls = await gateway.listPulls(repo.installationId, repo.fullName, {
            limit: 100,
            updatedSince: repo.lastEventAt ?? repo.connectedAt,
          });
          for (const pull of [...pulls].reverse()) await ingestPull(run, pull);
          await Repository.updateOne(
            { _id: repo._id },
            {
              $set: {
                lastEventAt: new Date(),
                ...(commits[0] ? { lastSeenCommitSha: commits[0].sha } : {}),
              },
            },
          );
        } catch (error) {
          if (meta.attempt < meta.maxAttempts) throw error;
          logger.error({ err: error, repositoryId }, 'Repository catch-up failed');
        } finally {
          finishRun(run);
          publishRepos(repo.projectId.toString());
        }
      });
    },
  };
}

export type CodeProcessor = ReturnType<typeof createCodeProcessor>;

/** After a restart: catch up every connected repository (GitHub does not resend missed events). */
export async function scheduleCatchUps(queue: JobQueue, logger: Logger): Promise<number> {
  const repos = await Repository.find({ disconnectedAt: null }).select('_id');
  for (const repo of repos) {
    await queue
      .enqueue('github.catch_up', { repositoryId: repo.id })
      .catch((error: unknown) => logger.warn({ err: error }, 'Could not queue a catch-up'));
  }
  return repos.length;
}
