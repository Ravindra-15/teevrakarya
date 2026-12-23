import { can } from './permissions';
import type { RequestStatus } from './requests';
import type { ProjectRole } from './roles';

/**
 * Code tracking (Phase 5): GitHub commits and pull requests that mention a request's key
 * (TK-12) link to it automatically, and merged pull requests move the request toward Done.
 */

export const CODE_LINK_KINDS = ['commit', 'pull_request'] as const;
export type CodeLinkKind = (typeof CODE_LINK_KINDS)[number];

/**
 * commit: linked | removed (rewritten away by a force-push)
 * pull request: open | merged | closed (closed without merging)
 * dismissed: a person unlinked it, so it is never linked again automatically
 * suggested: proposed by AI matching (Phase 6), waiting for a person
 */
export const CODE_LINK_STATES = [
  'linked',
  'removed',
  'open',
  'merged',
  'closed',
  'dismissed',
  'suggested',
] as const;
export type CodeLinkState = (typeof CODE_LINK_STATES)[number];

/** Where the key was found; suggestion: matched by embeddings, waiting for a person. */
export const CODE_LINK_SOURCES = [
  'commit_message',
  'pull_request',
  'branch',
  'manual',
  'suggestion',
] as const;
export type CodeLinkSource = (typeof CODE_LINK_SOURCES)[number];

export const IMPORT_STATUSES = ['pending', 'running', 'done', 'failed'] as const;
export type ImportStatus = (typeof IMPORT_STATUSES)[number];

/** Progress of one repository for one request. */
export const REPO_PROGRESS = ['waiting', 'working', 'in_review', 'merged', 'not_needed'] as const;
export type RepoProgress = (typeof REPO_PROGRESS)[number];

export const REPO_PROGRESS_LABELS: Record<RepoProgress, string> = {
  waiting: 'Waiting for code',
  working: 'In progress',
  in_review: 'In review',
  merged: 'Merged',
  not_needed: 'Not needed',
};

export const MAX_KEYS_PER_TEXT = 20;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Request numbers mentioned in a commit message, pull request or branch name, for a project
 * whose keys start with `prefix` ("TK-12", "tk-12", "[TK-12]", "feature/TK-12-login").
 * At most 20, without repeats, in the order they appear.
 */
export function findRequestNumbers(text: string, prefix: string): number[] {
  const pattern = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(prefix)}-(\\d{1,7})(?!\\d)`, 'gi');
  const numbers: number[] = [];
  for (const match of text.matchAll(pattern)) {
    const number = Number(match[1]);
    if (number > 0 && !numbers.includes(number)) numbers.push(number);
    if (numbers.length >= MAX_KEYS_PER_TEXT) break;
  }
  return numbers;
}

/** Commits, pull requests and files: the team only. Clients get a summary. */
export function canSeeCode(role: ProjectRole): boolean {
  return can(role, 'code.view');
}

/** Linking or unlinking code: PMs and tech leads on any request, developers on their own work. */
export function canLinkCode(input: { role: ProjectRole; isAssignee: boolean }): boolean {
  return (
    can(input.role, 'commit.link') || (can(input.role, 'commit.linkAssigned') && input.isAssignee)
  );
}

/** Saying which repositories a request needs ("a lead marks a repo not needed"). */
export function canSetRepoNeeds(role: ProjectRole): boolean {
  return can(role, 'commit.link');
}

/** What one repository's links say about the work in it. */
export function repoProgressOf(input: {
  notNeeded: boolean;
  links: { kind: CodeLinkKind; state: CodeLinkState; mergedIntoDoneBranch: boolean }[];
}): RepoProgress {
  if (input.notNeeded) return 'not_needed';
  const live = input.links.filter(
    (link) => link.state !== 'dismissed' && link.state !== 'suggested',
  );
  if (live.some((link) => link.kind === 'pull_request' && link.mergedIntoDoneBranch))
    return 'merged';
  if (live.some((link) => link.kind === 'pull_request' && link.state === 'open'))
    return 'in_review';
  if (live.some((link) => link.state !== 'removed')) return 'working';
  return 'waiting';
}

/** Every needed repository merged (or marked not needed), and at least one merged. */
export function allReposDone(progress: RepoProgress[]): boolean {
  return (
    progress.length > 0 &&
    progress.every((state) => state === 'merged' || state === 'not_needed') &&
    progress.includes('merged')
  );
}

export type CodeSignal = 'commit' | 'pull_request_open' | 'merged';

/**
 * Where code activity moves a request. Only forward, never backward, and never before the
 * project manager has approved it or after the client has accepted it:
 * - the first linked commit: Approved → In progress
 * - an open pull request: Approved / In progress → In review
 * - merged everywhere it is needed: → Done; merged in some repositories only: → In review
 */
export function codeMoveTarget(input: {
  status: RequestStatus;
  signal: CodeSignal;
  allDone: boolean;
}): RequestStatus | null {
  const { status, signal } = input;
  const working = status === 'approved' || status === 'in_progress';
  if (signal === 'commit') return status === 'approved' ? 'in_progress' : null;
  if (signal === 'pull_request_open') return working ? 'in_review' : null;
  if (input.allDone) return working || status === 'in_review' ? 'done' : null;
  return working ? 'in_review' : null;
}

export const shortSha = (sha: string) => sha.slice(0, 7);

/** A git branch name we accept from people (done branch). */
export const BRANCH_PATTERN = /^(?![./])(?!.*\.\.)(?!.*\/\/)(?!.*[/.]$)[A-Za-z0-9._/-]{1,100}$/;
