import {
  canLinkCode,
  canSeeCode,
  canSetRepoNeeds,
  shortSha,
  type CodeLinkDto,
  type CodeSuggestionDto,
  type CommitDto,
  type ManualCodeLinkInput,
  type RepoNeedInput,
  type RequestCodeDto,
} from '@teevrakarya/shared';
import { isObjectIdOrHexString } from 'mongoose';
import type { Logger } from 'pino';
import type { CodeAutomation } from '../github/automation';
import type { GitHubGateway } from '../github/gateway';
import { AppError, badRequest, conflict, forbidden, notFound } from '../lib/errors';
import {
  CodeLink,
  Commit,
  PullRequest,
  Repository,
  type CodeLinkDoc,
  type CommitDoc,
  type PullRequestDoc,
  type RepositoryDoc,
} from '../models/github.model';
import { WorkRequest, type RequestDoc } from '../models/request.model';
import type { UserDoc } from '../models/user.model';
import type { ProjectAccess } from './access';
import { recordAudit } from './audit';
import { findRequest, peopleById } from './requests';
import type { RequestMeta } from './types';

const firstLine = (text: string) => (text.split('\n')[0] ?? '').trim().slice(0, 500);

/**
 * Code on requests: what each role may see (clients get a summary, never commits or titles),
 * linking and unlinking by hand, and which repositories a request needs.
 */
export function createCodeService(deps: {
  gateway: GitHubGateway | null;
  automation: CodeAutomation;
  logger: Logger;
  webUrl: string;
}) {
  const { gateway, automation, logger } = deps;
  const web = deps.webUrl.replace(/\/$/, '');

  /** Developers can be limited to some repositories; everyone else sees all of them. */
  function repoScope(access: ProjectAccess): Set<string> | null {
    if (access.role !== 'developer') return null;
    const ids = access.membership?.repoIds ?? [];
    return ids.length ? new Set(ids.map(String)) : null;
  }

  async function findRepo(access: ProjectAccess, repositoryId: string): Promise<RepositoryDoc> {
    if (!isObjectIdOrHexString(repositoryId)) throw notFound('Repository not found.');
    const repo = await Repository.findOne({ _id: repositoryId, projectId: access.project._id });
    const scope = repoScope(access);
    if (!repo || (scope && !scope.has(repo.id))) throw notFound('Repository not found.');
    return repo;
  }

  async function fromGitHub<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      logger.warn({ err: error }, 'GitHub lookup failed');
      throw new AppError(503, 'GITHUB_UNAVAILABLE', 'We could not reach GitHub. Please try again.');
    }
  }

  async function findCommit(repo: RepositoryDoc, ref: string): Promise<CommitDoc | null> {
    const sha = ref.toLowerCase();
    // The ref is checked to be hexadecimal, so it is safe in a prefix match.
    const known = await Commit.findOne({ repositoryId: repo._id, sha: { $regex: `^${sha}` } });
    if (known || !gateway) return known;
    const info = await fromGitHub(() => gateway.getCommit(repo.installationId, repo.fullName, sha));
    if (!info) return null;
    return Commit.findOneAndUpdate(
      { repositoryId: repo._id, sha: info.sha },
      {
        $setOnInsert: {
          projectId: repo.projectId,
          sha: info.sha,
          message: info.message.slice(0, 2_000),
          authorName: info.authorName,
          authorLogin: info.authorLogin,
          committedAt: new Date(info.committedAt),
          url: `${web}/${repo.fullName}/commit/${info.sha}`,
          files: info.files ?? [],
        },
      },
      { upsert: true, returnDocument: 'after' },
    );
  }

  async function findPull(repo: RepositoryDoc, number: number): Promise<PullRequestDoc | null> {
    const known = await PullRequest.findOne({ repositoryId: repo._id, number });
    if (known || !gateway) return known;
    const info = await fromGitHub(() =>
      gateway.getPull(repo.installationId, repo.fullName, number),
    );
    if (!info) return null;
    return PullRequest.findOneAndUpdate(
      { repositoryId: repo._id, number },
      {
        $setOnInsert: {
          projectId: repo.projectId,
          number,
          url: `${web}/${repo.fullName}/pull/${number}`,
        },
        $set: {
          title: info.title.slice(0, 500),
          state: info.state,
          draft: info.draft,
          baseBranch: info.baseBranch,
          headBranch: info.headBranch,
          authorLogin: info.authorLogin,
          mergedAt: info.mergedAt ? new Date(info.mergedAt) : null,
          closedAt: info.closedAt ? new Date(info.closedAt) : null,
          githubUpdatedAt: new Date(info.updatedAt),
        },
      },
      { upsert: true, returnDocument: 'after' },
    );
  }

  async function auditCode(
    access: ProjectAccess,
    user: UserDoc,
    request: RequestDoc,
    action: string,
    after: Record<string, unknown>,
    meta: RequestMeta,
  ) {
    await recordAudit({
      actorId: user._id,
      actorRole: access.role,
      action,
      targetType: 'request',
      targetId: request._id,
      targetLabel: request.key,
      projectId: access.project._id,
      workspaceId: access.project.workspaceId,
      teamOnly: true,
      after,
      meta,
    });
  }

  /** Link DTOs with repository names and who linked them (team views only). */
  async function linkMapper(links: CodeLinkDoc[], mayLink: boolean) {
    const [repos, people] = await Promise.all([
      Repository.find({ _id: { $in: [...new Set(links.map((link) => link.repositoryId))] } }),
      peopleById(links.flatMap((link) => (link.linkedBy ? [link.linkedBy] : []))),
    ]);
    const repoById = new Map(repos.map((repo) => [repo.id, repo]));
    return (link: CodeLinkDoc): CodeLinkDto[] => {
      const repo = repoById.get(link.repositoryId.toString());
      if (!repo) return [];
      return [
        {
          id: link.id,
          kind: link.kind,
          state: link.state,
          source: link.source,
          repository: { id: repo.id, label: repo.label, fullName: repo.fullName },
          ref: link.ref,
          shortRef: link.kind === 'commit' ? shortSha(link.ref) : `#${link.ref}`,
          title: link.title,
          url: link.url,
          author: link.author,
          occurredAt: link.occurredAt.toISOString(),
          linkedBy: link.linkedBy ? (people.get(link.linkedBy.toString()) ?? null) : null,
          canUnlink: mayLink && !repo.disconnectedAt,
          score: link.score,
        },
      ];
    };
  }

  async function view(
    access: ProjectAccess,
    user: UserDoc,
    request: RequestDoc,
  ): Promise<RequestCodeDto> {
    const scope = repoScope(access);
    const visible = (repositoryId: string) => !scope || scope.has(repositoryId);
    const progress = (await automation.progressFor(request))
      .filter((entry) => visible(entry.repository.id))
      .map((entry) => ({
        repositoryId: entry.repository.id,
        label: entry.repository.label,
        progress: entry.progress,
        needed: entry.needed,
        disconnected: Boolean(entry.repository.disconnectedAt),
      }));
    const all = (
      await CodeLink.find({ requestId: request._id, state: { $ne: 'dismissed' } })
        .sort({ occurredAt: -1 })
        .limit(250)
    ).filter((link) => visible(link.repositoryId.toString()));
    const links = all.filter((link) => link.state !== 'suggested');
    const pending = all.filter((link) => link.state === 'suggested');
    const counts = {
      commits: links.filter((link) => link.kind === 'commit' && link.state === 'linked').length,
      pullRequests: links.filter((link) => link.kind === 'pull_request').length,
    };

    // Clients: a summary only. No commit messages, titles, authors or links to the code.
    if (!canSeeCode(access.role)) {
      return {
        progress,
        counts,
        links: null,
        suggestions: null,
        repositories: [],
        can: { link: false, setNeeds: false },
      };
    }

    const isAssignee = request.assigneeIds.some((id) => id.equals(user._id));
    const mayLink = canLinkCode({ role: access.role, isAssignee }) && !request.archivedAt;
    const [active, toDto] = await Promise.all([
      Repository.find({ projectId: access.project._id, disconnectedAt: null }).sort({ label: 1 }),
      linkMapper(all, mayLink),
    ]);
    const dtos = links.flatMap(toDto);
    const repositories = active
      .filter((repo) => visible(repo.id))
      .map((repo) => ({ id: repo.id, label: repo.label }));
    return {
      progress,
      counts,
      links: dtos,
      suggestions: pending.flatMap(toDto),
      repositories,
      can: {
        link: mayLink && repositories.length > 0,
        setNeeds: canSetRepoNeeds(access.role) && !request.archivedAt,
      },
    };
  }

  return {
    async requestCode(access: ProjectAccess, user: UserDoc, key: string): Promise<RequestCodeDto> {
      return view(access, user, await findRequest(access, key));
    },

    async link(
      access: ProjectAccess,
      user: UserDoc,
      key: string,
      input: ManualCodeLinkInput,
      meta: RequestMeta,
    ): Promise<RequestCodeDto> {
      const request = await findRequest(access, key);
      if (request.archivedAt) throw badRequest('VALIDATION_ERROR', 'Restore this request first.');
      const isAssignee = request.assigneeIds.some((id) => id.equals(user._id));
      if (!canLinkCode({ role: access.role, isAssignee })) {
        throw forbidden('You can link code only to work assigned to you.');
      }
      const repo = await findRepo(access, input.repositoryId);
      if (repo.disconnectedAt) {
        throw badRequest(
          'VALIDATION_ERROR',
          'This repository is disconnected; its links are read-only.',
        );
      }

      let data: {
        kind: 'commit' | 'pull_request';
        ref: string;
        state: 'linked' | 'removed' | 'open' | 'merged' | 'closed';
        title: string;
        url: string;
        author: string | null;
        occurredAt: Date;
        baseBranch: string | null;
      };
      if (input.kind === 'commit') {
        const commit = await findCommit(repo, input.ref);
        if (!commit) throw notFound(`We could not find that commit in ${repo.label}.`);
        data = {
          kind: 'commit',
          ref: commit.sha,
          state: commit.removedAt ? 'removed' : 'linked',
          title: firstLine(commit.message),
          url: commit.url,
          author: commit.authorLogin ?? commit.authorName,
          occurredAt: commit.committedAt,
          baseBranch: null,
        };
      } else {
        const number = Number(input.ref.replace('#', ''));
        const pull = await findPull(repo, number);
        if (!pull) throw notFound(`We could not find pull request #${number} in ${repo.label}.`);
        data = {
          kind: 'pull_request',
          ref: String(number),
          state: pull.state,
          title: pull.title,
          url: pull.url,
          author: pull.authorLogin,
          occurredAt: pull.mergedAt ?? pull.closedAt ?? pull.githubUpdatedAt,
          baseBranch: pull.baseBranch,
        };
      }

      const existing = await CodeLink.findOne({
        requestId: request._id,
        repositoryId: repo._id,
        kind: data.kind,
        ref: data.ref,
      });
      if (existing && existing.state !== 'dismissed') {
        throw conflict('CONFLICT', 'That is already linked to this request.');
      }
      if (existing) {
        existing.set({ ...data, source: 'manual', linkedBy: user._id });
        await existing.save();
      } else {
        await CodeLink.create({
          ...data,
          projectId: access.project._id,
          requestId: request._id,
          repositoryId: repo._id,
          source: 'manual',
          linkedBy: user._id,
        });
      }
      await auditCode(
        access,
        user,
        request,
        'code.linked',
        {
          repository: repo.label,
          kind: data.kind,
          ref: data.kind === 'commit' ? shortSha(data.ref) : `#${data.ref}`,
          manual: true,
        },
        meta,
      );
      automation.publishRequest(request);
      return view(access, user, request);
    },

    /** Unlinking marks the link dismissed, so GitHub activity never links it again. */
    async unlink(
      access: ProjectAccess,
      user: UserDoc,
      key: string,
      linkId: string,
      meta: RequestMeta,
    ): Promise<RequestCodeDto> {
      const request = await findRequest(access, key);
      if (!isObjectIdOrHexString(linkId)) throw notFound('Link not found.');
      const link = await CodeLink.findOne({ _id: linkId, requestId: request._id });
      if (!link || link.state === 'dismissed') throw notFound('Link not found.');
      const repo = await findRepo(access, link.repositoryId.toString());
      const isAssignee = request.assigneeIds.some((id) => id.equals(user._id));
      if (!canLinkCode({ role: access.role, isAssignee })) {
        throw forbidden('You can unlink code only from work assigned to you.');
      }
      if (repo.disconnectedAt) {
        throw badRequest(
          'VALIDATION_ERROR',
          'This repository is disconnected; its links are read-only.',
        );
      }
      link.state = 'dismissed';
      await link.save();
      await auditCode(
        access,
        user,
        request,
        'code.unlinked',
        {
          repository: repo.label,
          kind: link.kind,
          ref: link.kind === 'commit' ? shortSha(link.ref) : `#${link.ref}`,
        },
        meta,
      );
      automation.publishRequest(request);
      return view(access, user, request);
    },

    /** A lead adds a repository as needed, or marks it not needed (which may finish the work). */
    async setRepoNeed(
      access: ProjectAccess,
      user: UserDoc,
      key: string,
      repositoryId: string,
      input: RepoNeedInput,
      meta: RequestMeta,
    ): Promise<RequestCodeDto> {
      if (!canSetRepoNeeds(access.role)) {
        throw forbidden(
          'Only project managers and tech leads decide which repositories are needed.',
        );
      }
      const request = await findRequest(access, key);
      if (request.archivedAt) throw badRequest('VALIDATION_ERROR', 'Restore this request first.');
      const repo = await findRepo(access, repositoryId);
      if (input.needed && repo.disconnectedAt) {
        throw badRequest('VALIDATION_ERROR', 'This repository is disconnected.');
      }
      const updated = await WorkRequest.findOneAndUpdate(
        { _id: request._id },
        input.needed
          ? {
              $addToSet: { repoIds: repo._id },
              $pull: { reposNotNeeded: repo._id },
              $inc: { version: 1 },
            }
          : {
              $pull: { repoIds: repo._id },
              $addToSet: { reposNotNeeded: repo._id },
              $inc: { version: 1 },
            },
        { returnDocument: 'after' },
      );
      if (!updated) throw notFound('Request not found.');
      await auditCode(
        access,
        user,
        updated,
        input.needed ? 'code.repo_needed' : 'code.repo_not_needed',
        { repository: repo.label },
        meta,
      );
      automation.publishRequest(updated);
      if (!input.needed && (await automation.isAllDone(updated))) {
        await automation.automate(updated, 'merged', meta.via, { user, role: access.role });
      }
      const fresh = (await WorkRequest.findById(updated._id)) ?? updated;
      return view(access, user, fresh);
    },

    /**
     * A person decides on an AI suggestion: confirming links the commit (and moves the card as a
     * normal link would); rejecting dismisses it for good. Same rights as linking by hand.
     */
    async decideSuggestion(
      access: ProjectAccess,
      user: UserDoc,
      key: string,
      linkId: string,
      accept: boolean,
      meta: RequestMeta,
    ): Promise<RequestCodeDto> {
      const request = await findRequest(access, key);
      if (!isObjectIdOrHexString(linkId)) throw notFound('Suggestion not found.');
      const link = await CodeLink.findOne({
        _id: linkId,
        requestId: request._id,
        state: 'suggested',
      });
      if (!link) throw notFound('Suggestion not found.');
      const repo = await findRepo(access, link.repositoryId.toString());
      const isAssignee = request.assigneeIds.some((id) => id.equals(user._id));
      if (!canLinkCode({ role: access.role, isAssignee })) {
        throw forbidden('You can decide only on suggestions for work assigned to you.');
      }
      if (request.archivedAt) throw badRequest('VALIDATION_ERROR', 'Restore this request first.');
      const updated = await CodeLink.findOneAndUpdate(
        { _id: link._id, state: 'suggested' },
        { $set: accept ? { state: 'linked', linkedBy: user._id } : { state: 'dismissed' } },
        { returnDocument: 'after' },
      );
      if (!updated) throw conflict('CONFLICT', 'Someone already decided on this suggestion.');
      await auditCode(
        access,
        user,
        request,
        accept ? 'code.suggestion_confirmed' : 'code.suggestion_rejected',
        { repository: repo.label, kind: 'commit', ref: shortSha(link.ref), score: link.score },
        meta,
      );
      automation.publishRequest(request);
      if (accept && !repo.disconnectedAt) {
        await automation.automate(request, 'commit', meta.via, { user, role: access.role });
      }
      const fresh = (await WorkRequest.findById(request._id)) ?? request;
      return view(access, user, fresh);
    },

    /** Pending suggestions across the project, for the Code tab. */
    async suggestions(access: ProjectAccess, user: UserDoc): Promise<CodeSuggestionDto[]> {
      const scope = repoScope(access);
      const links = await CodeLink.find({
        projectId: access.project._id,
        state: 'suggested',
        ...(scope ? { repositoryId: { $in: [...scope] } } : {}),
      })
        .sort({ score: -1, occurredAt: -1 })
        .limit(50);
      const requests = await WorkRequest.find({
        _id: { $in: links.map((link) => link.requestId) },
        archivedAt: null,
      });
      const requestById = new Map(requests.map((request) => [request.id, request]));
      const toDto = await linkMapper(links, false);
      return links.flatMap((link) => {
        const request = requestById.get(link.requestId.toString());
        const [dto] = toDto(link);
        if (!request || !dto) return [];
        const canDecide = canLinkCode({
          role: access.role,
          isAssignee: request.assigneeIds.some((id) => id.equals(user._id)),
        });
        return [
          {
            link: dto,
            request: { key: request.key, title: request.title, status: request.status },
            canDecide,
          },
        ];
      });
    },

    /** Latest commits across the project's repositories, with the requests they mention. */
    async recentCommits(access: ProjectAccess, limit: number): Promise<CommitDto[]> {
      const scope = repoScope(access);
      const commits = await Commit.find({
        projectId: access.project._id,
        ...(scope ? { repositoryId: { $in: [...scope] } } : {}),
      })
        .sort({ committedAt: -1 })
        .limit(limit);
      const [repos, requests] = await Promise.all([
        Repository.find({ _id: { $in: commits.map((commit) => commit.repositoryId) } }),
        WorkRequest.find({
          projectId: access.project._id,
          number: { $in: [...new Set(commits.flatMap((commit) => commit.requestNumbers))] },
          ...(access.role === 'client_owner' || access.role === 'client_member'
            ? { internal: false }
            : {}),
        }).select('number key'),
      ]);
      const repoById = new Map(repos.map((repo) => [repo.id, repo]));
      const keyByNumber = new Map(requests.map((request) => [request.number, request.key]));
      return commits.map((commit) => {
        const repo = repoById.get(commit.repositoryId.toString());
        return {
          sha: commit.sha,
          shortSha: shortSha(commit.sha),
          title: firstLine(commit.message),
          authorName: commit.authorName,
          authorLogin: commit.authorLogin,
          committedAt: commit.committedAt.toISOString(),
          url: commit.url,
          repository: { id: repo?.id ?? '', label: repo?.label ?? 'Repository' },
          requestKeys: commit.requestNumbers.flatMap((number) => {
            const key = keyByNumber.get(number);
            return key ? [key] : [];
          }),
          removed: Boolean(commit.removedAt),
        };
      });
    },
  };
}

export type CodeService = ReturnType<typeof createCodeService>;
