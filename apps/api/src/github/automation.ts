import {
  allReposDone,
  codeMoveTarget,
  repoProgressOf,
  type CodeSignal,
  type ProjectRole,
  type RepoProgress,
  type RequestStatus,
} from '@teevrakarya/shared';
import type { Logger } from 'pino';
import { CodeLink, Repository, type RepositoryDoc } from '../models/github.model';
import { Project } from '../models/project.model';
import { WorkRequest, type RequestDoc } from '../models/request.model';
import type { UserDoc } from '../models/user.model';
import { Workspace } from '../models/workspace.model';
import type { Realtime } from '../realtime/types';
import type { ProjectAccess } from '../services/access';
import { recordAudit } from '../services/audit';
import type { NotificationService } from '../services/notifications';
import type { AuditVia } from '../services/types';

export interface RepoProgressEntry {
  repository: RepositoryDoc;
  progress: RepoProgress;
  needed: 'auto' | 'yes' | 'no';
}

/** A person whose action triggered the move (a lead marking the last repository not needed). */
export interface MoveActor {
  user: UserDoc;
  role: ProjectRole;
}

const REASONS: Record<CodeSignal, string> = {
  commit: 'commit_linked',
  pull_request_open: 'pull_request_opened',
  merged: 'pull_request_merged',
};

/**
 * How code moves requests: per-repository progress and the forward-only automatic moves.
 * Shared by webhook processing, catch-up jobs and the API (marking a repository not needed).
 */
export function createCodeAutomation(deps: {
  realtime: Realtime;
  notifications: NotificationService;
  logger: Logger;
}) {
  const { realtime, notifications, logger } = deps;

  function publishRequest(request: RequestDoc) {
    realtime.toProject(
      request.projectId.toString(),
      request.internal ? 'team' : 'all',
      'request.changed',
      { projectId: request.projectId.toString(), key: request.key },
    );
  }

  /** Progress of every repository that matters to this request, by label. */
  async function progressFor(request: RequestDoc): Promise<RepoProgressEntry[]> {
    const links = await CodeLink.find({
      requestId: request._id,
      state: { $nin: ['dismissed', 'suggested'] },
    });
    const ids = new Set([
      ...request.repoIds.map(String),
      ...request.reposNotNeeded.map(String),
      ...links.map((link) => link.repositoryId.toString()),
    ]);
    if (ids.size === 0) return [];
    const repos = await Repository.find({ _id: { $in: [...ids] } });
    return repos
      .map((repository) => {
        const notNeeded = request.reposNotNeeded.some((id) => id.equals(repository._id));
        const progress = repoProgressOf({
          notNeeded,
          links: links
            .filter((link) => link.repositoryId.equals(repository._id))
            .map((link) => ({
              kind: link.kind,
              state: link.state,
              mergedIntoDoneBranch:
                link.kind === 'pull_request' &&
                link.state === 'merged' &&
                link.baseBranch === repository.doneBranch,
            })),
        });
        const needed: RepoProgressEntry['needed'] = notNeeded
          ? 'no'
          : request.repoIds.some((id) => id.equals(repository._id))
            ? 'yes'
            : 'auto';
        return { repository, progress, needed };
      })
      .sort((a, b) => a.repository.label.localeCompare(b.repository.label));
  }

  /** Disconnected repositories can no longer merge, so only merged ones still count. */
  async function isAllDone(request: RequestDoc): Promise<boolean> {
    const entries = await progressFor(request);
    return allReposDone(
      entries
        .filter((entry) => !entry.repository.disconnectedAt || entry.progress === 'merged')
        .map((entry) => entry.progress),
    );
  }

  async function accessFor(request: RequestDoc): Promise<ProjectAccess | null> {
    const project = await Project.findById(request.projectId);
    const workspace = project ? await Workspace.findById(project.workspaceId) : null;
    if (!project || !workspace) return null;
    // Notifications only read the project; the role here is never used for a permission check.
    return {
      project,
      workspace,
      role: 'project_manager',
      source: 'workspace_admin',
      membership: null,
      workspaceMembership: null,
    };
  }

  /**
   * Moves a request forward if this code signal calls for it. Uses the version field like a
   * person's move, retrying once if someone changed the card at the same moment.
   */
  async function automate(
    request: RequestDoc,
    signal: CodeSignal,
    via: AuditVia,
    actor: MoveActor | null = null,
  ): Promise<RequestDoc | null> {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const current = await WorkRequest.findById(request._id);
      if (!current || current.archivedAt) return null;
      const allDone = signal === 'merged' ? await isAllDone(current) : false;
      const to = codeMoveTarget({ status: current.status, signal, allDone });
      if (!to) return null;
      const moved = await move(current, to, REASONS[signal], via, actor);
      if (moved) return moved;
    }
    logger.warn({ requestId: request.id }, 'Could not move a request after code activity');
    return null;
  }

  async function move(
    request: RequestDoc,
    to: RequestStatus,
    reason: string,
    via: AuditVia,
    actor: MoveActor | null,
  ): Promise<RequestDoc | null> {
    const from = request.status;
    const now = new Date();
    const updated = await WorkRequest.findOneAndUpdate(
      { _id: request._id, version: request.version, status: from },
      {
        $set: { status: to, rank: -now.getTime(), doneAt: to === 'done' ? now : null },
        $inc: { version: 1 },
      },
      { returnDocument: 'after' },
    );
    if (!updated) return null;
    await recordAudit({
      actorId: actor?.user._id ?? null,
      actorRole: actor?.role ?? null,
      action: 'request.moved',
      targetType: 'request',
      targetId: updated._id,
      targetLabel: updated.key,
      projectId: updated.projectId,
      workspaceId: updated.workspaceId,
      teamOnly: updated.internal,
      before: { status: from },
      after: { status: to, reason },
      meta: { ip: null, userAgent: null, via },
    });
    publishRequest(updated);
    const access = await accessFor(updated);
    if (access) await notifications.requestMoved(access, updated, actor?.user ?? null, from, to);
    return updated;
  }

  return { publishRequest, progressFor, isAllDone, automate };
}

export type CodeAutomation = ReturnType<typeof createCodeAutomation>;
