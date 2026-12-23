import { createHash, randomBytes } from 'node:crypto';
import {
  can,
  type AvailableRepoDto,
  type ConnectRepositoryInput,
  type GithubCallbackInput,
  type GithubSetupDto,
  type MemberReposInput,
  type RepositoryDto,
  type UpdateRepositoryInput,
} from '@teevrakarya/shared';
import { Types, isObjectIdOrHexString } from 'mongoose';
import type { Logger } from 'pino';
import { GitHubAuthError, type GitHubGateway } from '../github/gateway';
import {
  AppError,
  badRequest,
  conflict,
  forbidden,
  isDuplicateKeyError,
  notFound,
} from '../lib/errors';
import {
  GithubInstallation,
  GithubState,
  Repository,
  type RepositoryDoc,
} from '../models/github.model';
import { ProjectMembership } from '../models/project.model';
import type { UserDoc } from '../models/user.model';
import type { JobQueue } from '../queue/types';
import type { Realtime } from '../realtime/types';
import { getProjectAccess, type ProjectAccess } from './access';
import { logSecurityEvent, recordAudit } from './audit';
import { peopleById } from './requests';
import type { RequestMeta } from './types';

const STATE_TTL_MS = 10 * 60 * 1000;
const hash = (value: string) => createHash('sha256').update(value).digest('hex');

const notConfigured = () =>
  new AppError(
    409,
    'GITHUB_NOT_CONFIGURED',
    'GitHub is not set up on this server yet. Ask the person who runs Teevrakarya to add the GitHub App settings.',
  );

const unavailable = () =>
  new AppError(
    503,
    'GITHUB_UNAVAILABLE',
    'We could not reach GitHub. Please try again in a moment.',
  );

/** A short label from the repository's name: "verma/shopkart-web" → "shopkart-web". */
const defaultLabel = (fullName: string) => (fullName.split('/')[1] ?? fullName).slice(0, 40);

/**
 * Connecting GitHub and repositories. Only project managers and tech leads connect anything;
 * an installation is linked only after GitHub confirms the person can manage it.
 */
export function createGithubService(deps: {
  gateway: GitHubGateway | null;
  queue: JobQueue;
  realtime: Realtime;
  logger: Logger;
  webUrl: string;
}) {
  const { gateway, queue, realtime, logger } = deps;
  const web = deps.webUrl.replace(/\/$/, '');

  function requireGateway(): GitHubGateway {
    if (!gateway) throw notConfigured();
    return gateway;
  }

  function requireConnect(access: ProjectAccess) {
    if (!can(access.role, 'repo.connect')) {
      throw forbidden('Only project managers and tech leads connect GitHub.');
    }
  }

  async function githubCall<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof AppError) throw error;
      logger.warn({ err: error }, 'GitHub call failed');
      throw unavailable();
    }
  }

  function publishRepos(projectId: string) {
    realtime.toProject(projectId, 'team', 'repos.changed', { projectId });
  }

  async function findRepo(access: ProjectAccess, repositoryId: string): Promise<RepositoryDoc> {
    if (!isObjectIdOrHexString(repositoryId)) throw notFound('Repository not found.');
    const repo = await Repository.findOne({ _id: repositoryId, projectId: access.project._id });
    if (!repo) throw notFound('Repository not found.');
    return repo;
  }

  async function toDtos(repos: RepositoryDoc[], access: ProjectAccess): Promise<RepositoryDto[]> {
    const people = await peopleById(repos.map((repo) => repo.connectedBy));
    const manage = can(access.role, 'repo.connect');
    return repos.map((repo) => ({
      id: repo.id,
      fullName: repo.fullName,
      label: repo.label,
      htmlUrl: repo.htmlUrl,
      private: repo.private,
      techTags: [...repo.techTags],
      defaultBranch: repo.defaultBranch,
      doneBranch: repo.doneBranch,
      connectedAt: repo.connectedAt.toISOString(),
      connectedBy: people.get(repo.connectedBy.toString()) ?? null,
      disconnectedAt: repo.disconnectedAt?.toISOString() ?? null,
      lastEventAt: repo.lastEventAt?.toISOString() ?? null,
      importStatus: repo.importStatus,
      importedAt: repo.importedAt?.toISOString() ?? null,
      importSummary: repo.importSummary,
      can: { manage: manage && !repo.disconnectedAt },
    }));
  }

  /** Developers can be limited to some repositories; everyone else sees all of them. */
  function repoScope(access: ProjectAccess): Set<string> | null {
    if (access.role !== 'developer') return null;
    const ids = access.membership?.repoIds ?? [];
    return ids.length ? new Set(ids.map(String)) : null;
  }

  async function audit(
    access: ProjectAccess,
    user: UserDoc,
    entry: { action: string; repo?: RepositoryDoc; after?: Record<string, unknown> },
    meta: RequestMeta,
  ) {
    await recordAudit({
      actorId: user._id,
      actorRole: access.role,
      action: entry.action,
      targetType: entry.repo ? 'repository' : 'project',
      targetId: entry.repo?._id ?? access.project._id,
      targetLabel: entry.repo?.label ?? access.project.name,
      projectId: access.project._id,
      workspaceId: access.project.workspaceId,
      teamOnly: true,
      after: entry.after ?? null,
      meta,
    });
  }

  return {
    async setup(access: ProjectAccess): Promise<GithubSetupDto> {
      const installations = gateway
        ? await GithubInstallation.find({
            workspaceId: access.project.workspaceId,
            deletedAt: null,
          }).sort({ createdAt: 1 })
        : [];
      return {
        configured: Boolean(gateway),
        installations: installations.map((installation) => ({
          installationId: installation.installationId,
          account: installation.accountLogin,
          accountType: installation.accountType,
          linkedAt: installation.createdAt.toISOString(),
          suspended: Boolean(installation.suspendedAt),
        })),
        canConnect: can(access.role, 'repo.connect'),
      };
    },

    /** Step 1: a one-time state bound to this person and project, then off to GitHub. */
    async startInstall(access: ProjectAccess, user: UserDoc): Promise<{ url: string }> {
      requireConnect(access);
      const github = requireGateway();
      const token = randomBytes(32).toString('base64url');
      await GithubState.create({
        tokenHash: hash(token),
        userId: user._id,
        projectId: access.project._id,
        expiresAt: new Date(Date.now() + STATE_TTL_MS),
      });
      return { url: github.installUrl(token) };
    },

    /**
     * Step 2, back from GitHub. The installation id in the link could be anyone's, so GitHub is
     * asked, with this person's own sign-in, whether they can manage that installation.
     */
    async completeInstall(
      user: UserDoc,
      input: GithubCallbackInput,
      meta: RequestMeta,
    ): Promise<{ projectId: string }> {
      const github = requireGateway();
      const state = await GithubState.findOneAndUpdate(
        { tokenHash: hash(input.state), usedAt: null, expiresAt: { $gt: new Date() } },
        { $set: { usedAt: new Date() } },
        { returnDocument: 'after' },
      );
      if (!state) {
        throw badRequest(
          'LINK_INVALID',
          'This GitHub link has expired or was already used. Start again from the Code tab.',
        );
      }
      if (!state.userId.equals(user._id)) {
        await logSecurityEvent('github.state_mismatch', { userId: user._id, meta });
        throw forbidden('This GitHub link was started by someone else.');
      }
      const access = await getProjectAccess(user.id, state.projectId.toString());
      requireConnect(access);

      let userToken: string;
      try {
        userToken = await github.exchangeCode(input.code);
      } catch (error) {
        if (error instanceof GitHubAuthError) {
          throw badRequest('LINK_INVALID', 'GitHub did not accept the sign-in. Please try again.');
        }
        throw unavailable();
      }
      const allowed = await githubCall(() => github.userInstallationIds(userToken));
      if (!allowed.includes(input.installationId)) {
        await logSecurityEvent('github.installation_mismatch', {
          userId: user._id,
          meta,
          details: { installationId: input.installationId },
        });
        throw forbidden('Your GitHub account cannot manage that installation.');
      }
      const installation = await githubCall(() => github.getInstallation(input.installationId));
      if (!installation) throw notFound('That GitHub installation no longer exists.');

      await GithubInstallation.findOneAndUpdate(
        { installationId: installation.id, workspaceId: access.project.workspaceId },
        {
          $set: {
            accountLogin: installation.accountLogin,
            accountId: installation.accountId,
            accountType: installation.accountType,
            linkedBy: user._id,
            suspendedAt: installation.suspended ? new Date() : null,
            deletedAt: null,
          },
        },
        { upsert: true, returnDocument: 'after' },
      );
      await audit(
        access,
        user,
        { action: 'github.linked', after: { account: installation.accountLogin } },
        meta,
      );
      publishRepos(access.project.id);
      return { projectId: access.project.id };
    },

    /** Repositories the workspace's installations can see, marked if already connected. */
    async availableRepos(access: ProjectAccess): Promise<AvailableRepoDto[]> {
      requireConnect(access);
      const github = requireGateway();
      const installations = await GithubInstallation.find({
        workspaceId: access.project.workspaceId,
        deletedAt: null,
        suspendedAt: null,
      });
      const found: AvailableRepoDto[] = [];
      for (const installation of installations) {
        const repos = await githubCall(() =>
          github.listInstallationRepos(installation.installationId),
        );
        for (const repo of repos) {
          found.push({
            installationId: installation.installationId,
            githubRepoId: repo.id,
            fullName: repo.fullName,
            private: repo.private,
            defaultBranch: repo.defaultBranch,
            htmlUrl: `${web}/${repo.fullName}`,
            connectedTo: null,
          });
        }
      }
      const connected = await Repository.find({
        githubRepoId: { $in: found.map((repo) => repo.githubRepoId) },
        disconnectedAt: null,
      }).select('githubRepoId projectId');
      const owners = new Map(connected.map((repo) => [repo.githubRepoId, repo.projectId]));
      return found
        .map((repo) => {
          const owner = owners.get(repo.githubRepoId);
          return {
            ...repo,
            connectedTo: owner ? (owner.equals(access.project._id) ? 'this' : 'other') : null,
          } satisfies AvailableRepoDto;
        })
        .sort((a, b) => a.fullName.localeCompare(b.fullName));
    },

    async list(access: ProjectAccess): Promise<RepositoryDto[]> {
      const scope = repoScope(access);
      const repos = await Repository.find({ projectId: access.project._id }).sort({
        disconnectedAt: 1,
        label: 1,
      });
      return toDtos(
        repos.filter((repo) => !scope || scope.has(repo.id)),
        access,
      );
    },

    async connect(
      access: ProjectAccess,
      user: UserDoc,
      input: ConnectRepositoryInput,
      meta: RequestMeta,
    ): Promise<RepositoryDto> {
      requireConnect(access);
      const github = requireGateway();
      const installation = await GithubInstallation.findOne({
        installationId: input.installationId,
        workspaceId: access.project.workspaceId,
        deletedAt: null,
      });
      if (!installation) throw notFound('Link that GitHub account to this workspace first.');
      const info = await githubCall(() => github.getRepo(input.installationId, input.githubRepoId));
      if (!info) {
        throw notFound(
          'The GitHub app cannot see that repository. Add it to the app on GitHub first.',
        );
      }
      let repo: RepositoryDoc;
      try {
        repo = await Repository.create({
          projectId: access.project._id,
          workspaceId: access.project.workspaceId,
          installationId: input.installationId,
          githubRepoId: info.id,
          fullName: info.fullName,
          label: input.label ?? defaultLabel(info.fullName),
          htmlUrl: `${web}/${info.fullName}`,
          private: info.private,
          techTags: input.techTags ?? [],
          defaultBranch: info.defaultBranch,
          doneBranch: input.doneBranch ?? info.defaultBranch,
          connectedBy: user._id,
          connectedAt: new Date(),
          importStatus: 'pending',
        });
      } catch (error) {
        if (isDuplicateKeyError(error)) {
          throw conflict(
            'REPO_ALREADY_CONNECTED',
            'This repository is already connected to a project. Disconnect it there first.',
          );
        }
        throw error;
      }
      await audit(
        access,
        user,
        {
          action: 'repo.connected',
          repo,
          after: { fullName: repo.fullName, doneBranch: repo.doneBranch },
        },
        meta,
      );
      await queue.enqueue('github.import', { repositoryId: repo.id });
      publishRepos(access.project.id);
      const [dto] = await toDtos([repo], access);
      if (!dto) throw notFound('Repository not found.');
      return dto;
    },

    async update(
      access: ProjectAccess,
      user: UserDoc,
      repositoryId: string,
      input: UpdateRepositoryInput,
      meta: RequestMeta,
    ): Promise<RepositoryDto> {
      requireConnect(access);
      const repo = await findRepo(access, repositoryId);
      if (repo.disconnectedAt)
        throw badRequest('VALIDATION_ERROR', 'This repository is disconnected.');
      const before = {
        label: repo.label,
        techTags: [...repo.techTags],
        doneBranch: repo.doneBranch,
      };
      repo.set({
        ...(input.label !== undefined ? { label: input.label } : {}),
        ...(input.techTags !== undefined ? { techTags: input.techTags } : {}),
        ...(input.doneBranch !== undefined ? { doneBranch: input.doneBranch } : {}),
      });
      await repo.save();
      await recordAudit({
        actorId: user._id,
        actorRole: access.role,
        action: 'repo.updated',
        targetType: 'repository',
        targetId: repo._id,
        targetLabel: repo.label,
        projectId: access.project._id,
        workspaceId: access.project.workspaceId,
        teamOnly: true,
        before,
        after: { label: repo.label, techTags: [...repo.techTags], doneBranch: repo.doneBranch },
        meta,
      });
      publishRepos(access.project.id);
      const [dto] = await toDtos([repo], access);
      if (!dto) throw notFound('Repository not found.');
      return dto;
    },

    /** Fetch anything missed now (same as after a restart). */
    async sync(access: ProjectAccess, repositoryId: string): Promise<void> {
      requireConnect(access);
      requireGateway();
      const repo = await findRepo(access, repositoryId);
      if (repo.disconnectedAt)
        throw badRequest('VALIDATION_ERROR', 'This repository is disconnected.');
      await queue.enqueue('github.catch_up', { repositoryId: repo.id });
    },

    /** Stops tracking. Existing links stay visible, read-only. */
    async disconnect(
      access: ProjectAccess,
      user: UserDoc,
      repositoryId: string,
      meta: RequestMeta,
    ): Promise<RepositoryDto> {
      requireConnect(access);
      const repo = await findRepo(access, repositoryId);
      if (!repo.disconnectedAt) {
        repo.set({
          disconnectedAt: new Date(),
          disconnectedBy: user._id,
          disconnectReason: 'Disconnected in Teevrakarya',
        });
        await repo.save();
        await audit(access, user, { action: 'repo.disconnected', repo }, meta);
        publishRepos(access.project.id);
      }
      const [dto] = await toDtos([repo], access);
      if (!dto) throw notFound('Repository not found.');
      return dto;
    },

    /** Limit a developer to some of the project's repositories (an empty list means all). */
    async setMemberRepos(
      access: ProjectAccess,
      user: UserDoc,
      targetUserId: string,
      input: MemberReposInput,
      meta: RequestMeta,
    ): Promise<{ repoIds: string[] }> {
      requireConnect(access);
      if (!isObjectIdOrHexString(targetUserId)) throw notFound('Member not found.');
      const membership = await ProjectMembership.findOne({
        projectId: access.project._id,
        userId: targetUserId,
      });
      if (!membership) throw notFound('Member not found.');
      if (membership.role !== 'developer') {
        throw badRequest('VALIDATION_ERROR', 'Only developers can be limited to repositories.');
      }
      const ids = [...new Set(input.repoIds)];
      const valid = await Repository.countDocuments({
        _id: { $in: ids },
        projectId: access.project._id,
        disconnectedAt: null,
      });
      if (valid !== ids.length) {
        throw badRequest('VALIDATION_ERROR', 'Choose repositories connected to this project.');
      }
      const before = membership.repoIds.map(String);
      membership.repoIds = ids.map((id) => new Types.ObjectId(id));
      await membership.save();
      await recordAudit({
        actorId: user._id,
        actorRole: access.role,
        action: 'repo.member_limited',
        targetType: 'user',
        targetId: membership.userId,
        targetLabel: null,
        projectId: access.project._id,
        workspaceId: access.project.workspaceId,
        teamOnly: true,
        before: { repoIds: before },
        after: { repoIds: ids },
        meta,
      });
      realtime.toProject(access.project.id, 'team', 'members.changed', {
        projectId: access.project.id,
      });
      realtime.refreshProject(membership.userId.toString(), access.project.id);
      return { repoIds: ids };
    },
  };
}

export type GithubService = ReturnType<typeof createGithubService>;
