import {
  REPO_PROGRESS_LABELS,
  type CodeLinkDto,
  type RepoProgress,
  type RequestCodeSummary,
} from '@teevrakarya/shared';

export const CODE_PERMISSIONS = ['code.view'];

export const PROGRESS_STYLES: Record<RepoProgress, string> = {
  waiting: 'bg-muted text-muted-foreground',
  working: 'bg-accent text-accent-foreground',
  in_review: 'bg-warning-soft text-foreground',
  merged: 'bg-success-soft text-success',
  not_needed: 'bg-muted text-muted-foreground line-through',
};

export const progressLabel = (progress: RepoProgress) => REPO_PROGRESS_LABELS[progress];

export const LINK_STATE_LABELS: Record<CodeLinkDto['state'], string> = {
  linked: 'Linked',
  removed: 'Removed by a force-push',
  open: 'Open',
  merged: 'Merged',
  closed: 'Closed without merging',
  dismissed: 'Unlinked',
  suggested: 'Suggested',
};

export const LINK_SOURCE_LABELS: Record<CodeLinkDto['source'], string> = {
  commit_message: 'Found in the commit message',
  pull_request: 'Found in the pull request',
  branch: 'Found in the branch name',
  manual: 'Linked by hand',
  suggestion: 'Suggested by AI and confirmed',
};

/** "0.836" → "84% match". */
export const matchText = (score: number | null) =>
  score === null ? 'Suggested' : `${Math.round(Math.max(0, Math.min(1, score)) * 100)}% match`;

/** One short phrase for a card badge, or null when no code is linked. */
export function codeBadgeText(code: RequestCodeSummary): string | null {
  if (code.progress === 'merged') return 'Merged';
  if (code.progress === 'in_review') return code.pullRequests === 1 ? '1 PR open' : 'In review';
  if (code.commits > 0) return code.commits === 1 ? '1 commit' : `${code.commits} commits`;
  return null;
}

/** Only links to GitHub (or the configured GitHub host over https) are ever rendered as links. */
export function safeExternalUrl(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' ? parsed.toString() : null;
  } catch {
    return null;
  }
}

/** "React, Vite , react" → ["React", "Vite", "react"] (no repeats, at most 6). */
export const parseTags = (text: string) =>
  [
    ...new Set(
      text
        .split(',')
        .map((tag) => tag.trim())
        .filter(Boolean),
    ),
  ].slice(0, 6);
