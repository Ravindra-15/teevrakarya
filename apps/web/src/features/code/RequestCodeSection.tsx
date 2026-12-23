import type { CodeLinkDto, ProjectDto, RequestDto } from '@teevrakarya/shared';
import {
  ExternalLink,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  Check,
  Link2,
  Loader2,
  Sparkles,
  X,
  Unlink,
} from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { NativeSelect } from '@/components/common/NativeSelect';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { useFormatters } from '@/hooks/use-formatters';
import { errorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';
import {
  LINK_SOURCE_LABELS,
  LINK_STATE_LABELS,
  matchText,
  PROGRESS_STYLES,
  progressLabel,
  safeExternalUrl,
} from './code-text';
import {
  useDecideSuggestion,
  useLinkCode,
  useRequestCode,
  useSetRepoNeed,
  useUnlinkCode,
} from './queries';

function LinkIcon({ link, className }: { link: CodeLinkDto; className: string }) {
  if (link.kind === 'commit')
    return <GitCommitHorizontal className={className} aria-hidden="true" />;
  if (link.state === 'merged') return <GitMerge className={className} aria-hidden="true" />;
  if (link.state === 'closed')
    return <GitPullRequestClosed className={className} aria-hidden="true" />;
  return <GitPullRequest className={className} aria-hidden="true" />;
}

function LinkRow({
  link,
  onUnlink,
  busy,
}: {
  link: CodeLinkDto;
  onUnlink: () => void;
  busy: boolean;
}) {
  const { dateTime } = useFormatters();
  const url = safeExternalUrl(link.url);
  const faded = link.state === 'removed' || link.state === 'closed';
  return (
    <li className="flex gap-3 py-2.5">
      <LinkIcon
        link={link}
        className={cn(
          'mt-0.5 size-4 shrink-0',
          link.state === 'merged' ? 'text-success' : 'text-muted-foreground',
        )}
      />
      <div className="grid min-w-0 flex-1 gap-1">
        <p
          className={cn(
            'text-sm font-medium wrap-break-word',
            faded && 'text-muted-foreground line-through',
          )}
        >
          {url ? (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="underline-offset-4 hover:underline"
            >
              {link.title || link.shortRef}
              <ExternalLink className="ml-1 inline size-3" aria-hidden="true" />
              <span className="sr-only">(opens GitHub in a new tab)</span>
            </a>
          ) : (
            link.title || link.shortRef
          )}
        </p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <code className="font-mono">{link.shortRef}</code>
          <span>{link.repository.label}</span>
          {link.author ? <span>{link.author}</span> : null}
          <time dateTime={link.occurredAt}>{dateTime(link.occurredAt)}</time>
          <span title={LINK_SOURCE_LABELS[link.source]}>
            {link.linkedBy
              ? `linked by ${link.linkedBy.name}`
              : LINK_SOURCE_LABELS[link.source].toLowerCase()}
          </span>
        </p>
      </div>
      <Badge
        variant="outline"
        className={cn(
          'h-fit shrink-0',
          link.state === 'merged' && 'border-transparent bg-success-soft text-success',
        )}
      >
        {link.kind === 'commit' && link.state === 'linked'
          ? 'Commit'
          : LINK_STATE_LABELS[link.state]}
      </Badge>
      {link.canUnlink ? (
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label={`Unlink ${link.shortRef}`}
          onClick={onUnlink}
          disabled={busy}
        >
          <Unlink />
        </Button>
      ) : null}
    </li>
  );
}

function LinkForm({
  projectId,
  requestKey,
  repositories,
}: {
  projectId: string;
  requestKey: string;
  repositories: { id: string; label: string }[];
}) {
  const link = useLinkCode(projectId, requestKey);
  const [open, setOpen] = useState(false);
  const [repositoryId, setRepositoryId] = useState(repositories[0]?.id ?? '');
  const [kind, setKind] = useState<'commit' | 'pull_request'>('pull_request');
  const [ref, setRef] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return (
      <Button size="sm" variant="outline" className="w-fit" onClick={() => setOpen(true)}>
        <Link2 /> Link a commit or pull request
      </Button>
    );
  }

  async function submit() {
    const value = ref.trim();
    const valid = kind === 'commit' ? /^[0-9a-f]{7,40}$/i.test(value) : /^#?\d{1,7}$/.test(value);
    if (!valid) {
      setError(
        kind === 'commit'
          ? 'Paste a commit SHA (at least 7 characters).'
          : 'Type a pull request number, for example 42.',
      );
      return;
    }
    setError(null);
    try {
      await link.mutateAsync({ repositoryId, kind, ref: value });
      toast.success('Linked.');
      setRef('');
      setOpen(false);
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  return (
    <form
      className="grid gap-3 rounded-lg border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="grid gap-1.5">
          <Label htmlFor={`link-repo-${requestKey}`}>Repository</Label>
          <NativeSelect
            id={`link-repo-${requestKey}`}
            value={repositoryId}
            onChange={(event) => setRepositoryId(event.target.value)}
          >
            {repositories.map((repo) => (
              <option key={repo.id} value={repo.id}>
                {repo.label}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={`link-kind-${requestKey}`}>What</Label>
          <NativeSelect
            id={`link-kind-${requestKey}`}
            value={kind}
            onChange={(event) => setKind(event.target.value as 'commit' | 'pull_request')}
          >
            <option value="pull_request">Pull request</option>
            <option value="commit">Commit</option>
          </NativeSelect>
        </div>
      </div>
      <div className="grid gap-1.5">
        <Label htmlFor={`link-ref-${requestKey}`}>
          {kind === 'commit' ? 'Commit SHA' : 'Pull request number'}
        </Label>
        <Input
          id={`link-ref-${requestKey}`}
          value={ref}
          onChange={(event) => setRef(event.target.value)}
          placeholder={kind === 'commit' ? 'a1b2c3d' : '42'}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `link-error-${requestKey}` : undefined}
          autoComplete="off"
        />
        {error ? (
          <p id={`link-error-${requestKey}`} className="text-sm font-medium text-destructive">
            {error}
          </p>
        ) : null}
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={link.isPending}>
          {link.isPending ? <Loader2 className="animate-spin" /> : null}
          Link
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/**
 * Code for one request. The team sees commits and pull requests; clients see how far each part
 * of the work has got, without any code details (the server never sends them).
 */
export function RequestCodeSection({
  project,
  request,
}: {
  project: ProjectDto;
  request: RequestDto;
}) {
  const code = useRequestCode(project.id, request.key);
  const unlink = useUnlinkCode(project.id, request.key);
  const setNeed = useSetRepoNeed(project.id, request.key);
  const decide = useDecideSuggestion(project.id);

  return (
    <section aria-labelledby={`code-${request.id}`} className="grid gap-3">
      <h3 id={`code-${request.id}`} className="font-semibold">
        Code
      </h3>
      {code.isPending ? (
        <div className="grid gap-2" role="status" aria-label="Loading code">
          <Skeleton className="h-6 w-2/3" />
          <Skeleton className="h-12 w-full" />
        </div>
      ) : code.isError ? (
        <p className="text-sm text-destructive">
          Could not load the code.{' '}
          <button type="button" className="underline" onClick={() => void code.refetch()}>
            Try again
          </button>
        </p>
      ) : (
        <>
          {code.data.progress.length ? (
            <ul className="flex flex-wrap gap-2" aria-label="Progress per repository">
              {code.data.progress.map((repo) => (
                <li
                  key={repo.repositoryId}
                  className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-sm"
                >
                  <span className="font-medium">{repo.label}</span>
                  <Badge className={cn('border-transparent', PROGRESS_STYLES[repo.progress])}>
                    {progressLabel(repo.progress)}
                  </Badge>
                  {code.data.can.setNeeds && !repo.disconnected && repo.progress !== 'merged' ? (
                    <button
                      type="button"
                      className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                      disabled={setNeed.isPending}
                      onClick={() =>
                        setNeed.mutate(
                          { repositoryId: repo.repositoryId, needed: repo.needed === 'no' },
                          { onError: (error) => toast.error(errorMessage(error)) },
                        )
                      }
                    >
                      {repo.needed === 'no' ? 'Needed after all' : 'Not needed'}
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : null}

          {code.data.can.setNeeds
            ? (() => {
                const unused = code.data.repositories.filter(
                  (repo) => !code.data.progress.some((entry) => entry.repositoryId === repo.id),
                );
                return unused.length ? (
                  <NativeSelect
                    aria-label="Add a repository this request needs"
                    value=""
                    className="w-full sm:w-72"
                    onChange={(event) =>
                      event.target.value &&
                      setNeed.mutate(
                        { repositoryId: event.target.value, needed: true },
                        { onError: (error) => toast.error(errorMessage(error)) },
                      )
                    }
                  >
                    <option value="">Also needs a repository…</option>
                    {unused.map((repo) => (
                      <option key={repo.id} value={repo.id}>
                        {repo.label}
                      </option>
                    ))}
                  </NativeSelect>
                ) : null;
              })()
            : null}

          {code.data.counts.commits || code.data.counts.pullRequests ? (
            <p className="text-sm text-muted-foreground">
              {code.data.counts.commits} {code.data.counts.commits === 1 ? 'commit' : 'commits'} ·{' '}
              {code.data.counts.pullRequests}{' '}
              {code.data.counts.pullRequests === 1 ? 'pull request' : 'pull requests'} linked
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              {code.data.links
                ? `No code linked yet. Mention ${request.key} in a commit message, branch name or pull request and it links here by itself.`
                : 'No code yet. You will see progress here as the team works on it.'}
            </p>
          )}

          {code.data.links?.length ? (
            <ul className="divide-y rounded-lg border px-3">
              {code.data.links.map((link) => (
                <LinkRow
                  key={link.id}
                  link={link}
                  busy={unlink.isPending}
                  onUnlink={() =>
                    unlink.mutate(link.id, {
                      onSuccess: () =>
                        toast.success(
                          `${link.shortRef} unlinked. It will not be linked again by itself.`,
                        ),
                      onError: (error) => toast.error(errorMessage(error)),
                    })
                  }
                />
              ))}
            </ul>
          ) : null}

          {code.data.suggestions?.length ? (
            <div className="grid gap-2 rounded-lg border border-dashed p-3">
              <p className="flex items-center gap-1.5 text-sm font-medium">
                <Sparkles className="size-4 text-primary" aria-hidden="true" />
                Suggested by AI
              </p>
              <p className="text-xs text-muted-foreground">
                These commits mention no request, but read like this one. Nothing links until
                someone confirms.
              </p>
              <ul className="divide-y">
                {code.data.suggestions.map((link) => (
                  <li key={link.id} className="flex flex-wrap items-center gap-2 py-2">
                    <div className="grid min-w-0 flex-1 gap-0.5">
                      <p
                        className="line-clamp-2 text-sm font-medium wrap-break-word"
                        title={link.title}
                      >
                        {link.title || link.shortRef}
                      </p>
                      <p className="flex flex-wrap gap-x-1 text-xs text-muted-foreground">
                        <code className="font-mono">{link.shortRef}</code>
                        <span className="whitespace-nowrap">· {link.repository.label}</span>
                        {link.author ? (
                          <span className="whitespace-nowrap">· {link.author}</span>
                        ) : null}
                      </p>
                    </div>
                    <Badge variant="secondary">{matchText(link.score)}</Badge>
                    {link.canUnlink ? (
                      <span className="flex gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={decide.isPending}
                          onClick={() =>
                            decide.mutate(
                              { requestKey: request.key, linkId: link.id, accept: true },
                              {
                                onSuccess: () => toast.success(`${link.shortRef} linked.`),
                                onError: (error) => toast.error(errorMessage(error)),
                              },
                            )
                          }
                        >
                          <Check /> Confirm
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={decide.isPending}
                          aria-label={`Not this: ${link.shortRef}`}
                          onClick={() =>
                            decide.mutate(
                              { requestKey: request.key, linkId: link.id, accept: false },
                              { onError: (error) => toast.error(errorMessage(error)) },
                            )
                          }
                        >
                          <X /> Not this
                        </Button>
                      </span>
                    ) : null}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          {code.data.can.link ? (
            <LinkForm
              projectId={project.id}
              requestKey={request.key}
              repositories={code.data.repositories}
            />
          ) : null}
        </>
      )}
    </section>
  );
}
