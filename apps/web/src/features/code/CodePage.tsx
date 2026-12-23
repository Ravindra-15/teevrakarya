import type { RepositoryDto } from '@teevrakarya/shared';
import {
  ExternalLink,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  Lock,
  Pencil,
  PlugZap,
  Plus,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Unplug,
} from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState, ErrorState } from '@/components/common/States';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useProjectContext } from '@/features/projects/project-context';
import { useFormatters } from '@/hooks/use-formatters';
import { usePageTitle } from '@/hooks/use-page-title';
import { errorMessage } from '@/lib/errors';
import { safeExternalUrl } from './code-text';
import { ConnectRepoDialog } from './ConnectRepoDialog';
import { EditRepoDialog } from './EditRepoDialog';
import { matchText } from './code-text';
import {
  useDecideSuggestion,
  useDisconnectRepo,
  useGithubSetup,
  useRecentCommits,
  useRepositories,
  useStartInstall,
  useSuggestions,
  useSyncRepo,
} from './queries';

function ExternalAnchor({ href, children }: { href: string; children: React.ReactNode }) {
  const url = safeExternalUrl(href);
  if (!url) return <>{children}</>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex min-w-0 items-center gap-1 underline-offset-4 hover:underline"
    >
      {children}
      <ExternalLink className="size-3 shrink-0" aria-hidden="true" />
      <span className="sr-only">(opens GitHub in a new tab)</span>
    </a>
  );
}

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;

function ImportLine({ repo }: { repo: RepositoryDto }) {
  const { dateTime } = useFormatters();
  if (repo.disconnectedAt) {
    return (
      <p className="text-sm text-muted-foreground">
        Disconnected {dateTime(repo.disconnectedAt)}. Its links stay on requests, read-only.
      </p>
    );
  }
  if (repo.importStatus === 'pending' || repo.importStatus === 'running') {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
        Importing the latest commits and pull requests…
      </p>
    );
  }
  if (repo.importStatus === 'failed') {
    return (
      <p className="text-sm text-destructive">
        The first import did not finish. Use “Sync now” to try again.
      </p>
    );
  }
  return (
    <p className="text-sm text-muted-foreground">
      {repo.importSummary
        ? `Imported ${plural(repo.importSummary.commits, 'commit')} and ${plural(repo.importSummary.pullRequests, 'pull request')}; ${repo.importSummary.linked} linked to requests.`
        : 'Imported.'}
      {repo.lastEventAt ? ` Last activity ${dateTime(repo.lastEventAt)}.` : ''}
    </p>
  );
}

function RepositoryCard({
  repo,
  onEdit,
  onSync,
  onDisconnect,
  syncing,
}: {
  repo: RepositoryDto;
  onEdit: () => void;
  onSync: () => void;
  onDisconnect: () => void;
  syncing: boolean;
}) {
  return (
    <li className="grid gap-3 rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-accent text-accent-foreground">
          <FolderGit2 className="size-5" aria-hidden="true" />
        </span>
        <div className="grid min-w-0 flex-1 gap-0.5">
          <p className="flex flex-wrap items-center gap-2 font-semibold">
            <span className="truncate">{repo.label}</span>
            {repo.private ? (
              <Badge variant="outline" className="gap-1">
                <Lock aria-hidden="true" /> Private
              </Badge>
            ) : null}
            {repo.disconnectedAt ? <Badge variant="outline">Disconnected</Badge> : null}
          </p>
          <p className="truncate text-sm text-muted-foreground">
            <ExternalAnchor href={repo.htmlUrl}>{repo.fullName}</ExternalAnchor>
          </p>
        </div>
      </div>
      {repo.techTags.length ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Tech stack">
          {repo.techTags.map((tag) => (
            <li key={tag}>
              <Badge variant="secondary">{tag}</Badge>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="flex items-center gap-2 text-sm">
        <GitBranch className="size-4 text-muted-foreground" aria-hidden="true" />
        <span>
          Done when merged into{' '}
          <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{repo.doneBranch}</code>
        </span>
      </p>
      <ImportLine repo={repo} />
      {repo.can.manage ? (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={onEdit}>
            <Pencil /> Edit
          </Button>
          <Button size="sm" variant="outline" onClick={onSync} disabled={syncing}>
            <RefreshCw
              className={syncing ? 'animate-spin motion-reduce:animate-none' : undefined}
            />
            Sync now
          </Button>
          <Button size="sm" variant="ghost" onClick={onDisconnect}>
            <Unplug /> Disconnect
          </Button>
        </div>
      ) : null}
    </li>
  );
}

function Suggestions({ projectId }: { projectId: string }) {
  const suggestions = useSuggestions(projectId);
  const decide = useDecideSuggestion(projectId);
  if (!suggestions.data?.length) return null;
  return (
    <section aria-labelledby="suggestions" className="grid gap-3">
      <div className="grid gap-1">
        <h2 id="suggestions" className="flex items-center gap-2 text-lg font-semibold">
          <Sparkles className="size-5 text-primary" aria-hidden="true" /> Suggested links
        </h2>
        <p className="text-sm text-muted-foreground">
          Commits that mention no request but read like one. Confirm the right ones; nothing links
          on its own.
        </p>
      </div>
      <ul className="divide-y rounded-xl border bg-card">
        {suggestions.data.map(({ link, request, canDecide }) => (
          <li key={link.id} className="flex flex-col gap-3 p-3 sm:flex-row sm:items-center sm:p-4">
            <div className="grid min-w-0 flex-1 gap-1">
              <p className="truncate text-sm font-medium" title={link.title}>
                {link.title || link.shortRef}
              </p>
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                <code className="font-mono">{link.shortRef}</code>
                <span>{link.repository.label}</span>
                <span aria-hidden="true">→</span>
                <Link
                  to={`/app/projects/${projectId}/board?request=${encodeURIComponent(request.key)}`}
                  className="font-medium text-foreground hover:underline"
                >
                  {request.key} {request.title}
                </Link>
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant="secondary">{matchText(link.score)}</Badge>
              {canDecide ? (
                <>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={decide.isPending}
                    onClick={() =>
                      decide.mutate(
                        { requestKey: request.key, linkId: link.id, accept: true },
                        {
                          onSuccess: () =>
                            toast.success(`${link.shortRef} linked to ${request.key}.`),
                          onError: (error) => toast.error(errorMessage(error)),
                        },
                      )
                    }
                  >
                    Confirm
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={decide.isPending}
                    onClick={() =>
                      decide.mutate(
                        { requestKey: request.key, linkId: link.id, accept: false },
                        { onError: (error) => toast.error(errorMessage(error)) },
                      )
                    }
                  >
                    Not this
                  </Button>
                </>
              ) : null}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function RecentCommits({ projectId }: { projectId: string }) {
  const commits = useRecentCommits(projectId);
  const { dateTime } = useFormatters();
  return (
    <section aria-labelledby="recent-commits" className="grid gap-3">
      <h2 id="recent-commits" className="text-lg font-semibold">
        Recent commits
      </h2>
      {commits.isPending ? (
        <div className="grid gap-2" role="status" aria-label="Loading commits">
          {[0, 1, 2].map((row) => (
            <Skeleton key={row} className="h-14 w-full rounded-lg" />
          ))}
        </div>
      ) : commits.isError ? (
        <ErrorState error={commits.error} onRetry={() => void commits.refetch()} />
      ) : commits.data.length === 0 ? (
        <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
          No commits yet. They appear here as soon as someone pushes.
        </p>
      ) : (
        <ul className="divide-y rounded-xl border bg-card">
          {commits.data.map((commit) => (
            <li key={`${commit.repository.id}-${commit.sha}`} className="flex gap-3 p-3 sm:p-4">
              <GitCommitHorizontal
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <div className="grid min-w-0 flex-1 gap-1">
                <p className="truncate text-sm font-medium" title={commit.title}>
                  {commit.title || '(no message)'}
                </p>
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                  <code className="font-mono">
                    <ExternalAnchor href={commit.url}>{commit.shortSha}</ExternalAnchor>
                  </code>
                  <span>{commit.repository.label}</span>
                  {commit.authorLogin || commit.authorName ? (
                    <span>{commit.authorLogin ?? commit.authorName}</span>
                  ) : null}
                  <time dateTime={commit.committedAt}>{dateTime(commit.committedAt)}</time>
                  {commit.removed ? <Badge variant="outline">Removed by a force-push</Badge> : null}
                </p>
              </div>
              {commit.requestKeys.length ? (
                <ul className="flex shrink-0 flex-wrap items-start justify-end gap-1">
                  {commit.requestKeys.map((key) => (
                    <li key={key}>
                      <Link
                        to={`/app/projects/${projectId}/board?request=${encodeURIComponent(key)}`}
                        className="rounded-md bg-accent px-1.5 py-0.5 font-mono text-xs text-accent-foreground hover:underline"
                      >
                        {key}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function CodePage() {
  const { project } = useProjectContext();
  usePageTitle(`Code · ${project.name}`);
  const canSee = (project.permissions as string[]).includes('code.view');
  const setup = useGithubSetup(project.id, canSee);
  const repos = useRepositories(project.id, canSee);
  const install = useStartInstall(project.id);
  const sync = useSyncRepo(project.id);
  const disconnect = useDisconnectRepo(project.id);
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<RepositoryDto | null>(null);
  const [removing, setRemoving] = useState<RepositoryDto | null>(null);

  if (!canSee) {
    return (
      <EmptyState
        icon={Lock}
        title="Code is for the team"
        description="You see each request’s progress on the board instead."
      />
    );
  }
  if (setup.isPending) {
    return (
      <div className="grid gap-4" role="status" aria-label="Loading code">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-40 w-full rounded-xl" />
      </div>
    );
  }
  if (setup.isError) return <ErrorState error={setup.error} onRetry={() => void setup.refetch()} />;

  const { configured, installations, canConnect } = setup.data;
  const connectGitHub = () =>
    install.mutate(undefined, {
      onSuccess: ({ url }) => window.location.assign(url),
      onError: (error) => toast.error(errorMessage(error)),
    });

  if (!configured) {
    return (
      <EmptyState
        icon={FolderGit2}
        title="GitHub is not set up on this server"
        description="Whoever runs Teevrakarya needs to add the GitHub App settings (the README explains how). Until then, requests are tracked by hand."
      />
    );
  }

  const active = (repos.data ?? []).filter((repo) => !repo.disconnectedAt);
  const disconnected = (repos.data ?? []).filter((repo) => repo.disconnectedAt);

  return (
    <div className="grid gap-8">
      <section
        aria-labelledby="github-connection"
        className="flex flex-col gap-4 rounded-xl border bg-card p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5"
      >
        <div className="grid gap-1">
          <h2 id="github-connection" className="text-lg font-semibold">
            GitHub
          </h2>
          {installations.length ? (
            <p className="text-sm text-muted-foreground">
              Connected to{' '}
              {installations
                .map(
                  (installation) =>
                    `${installation.account}${installation.suspended ? ' (suspended)' : ''}`,
                )
                .join(', ')}
              . Mention a request’s key, like{' '}
              <code className="rounded bg-muted px-1 text-xs">TK-12</code>, in a commit, branch or
              pull request and it links automatically.
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              Not connected yet. The Teevrakarya app only reads code, pull requests and metadata; it
              can never change your repositories.
            </p>
          )}
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <ShieldCheck className="size-3.5 text-success" aria-hidden="true" />
            Read-only access · webhook deliveries are signed and checked
          </p>
        </div>
        {canConnect ? (
          <div className="flex flex-wrap gap-2">
            {installations.length ? (
              <Button onClick={() => setAdding(true)}>
                <Plus /> Add repository
              </Button>
            ) : null}
            <Button
              variant={installations.length ? 'outline' : 'default'}
              onClick={connectGitHub}
              disabled={install.isPending}
            >
              {install.isPending ? <Loader2 className="animate-spin" /> : <PlugZap />}
              {installations.length ? 'Connect another account' : 'Connect GitHub'}
            </Button>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="repositories" className="grid gap-3">
        <h2 id="repositories" className="text-lg font-semibold">
          Repositories
        </h2>
        {repos.isPending ? (
          <div
            className="grid gap-3 sm:grid-cols-2"
            role="status"
            aria-label="Loading repositories"
          >
            <Skeleton className="h-48 rounded-xl" />
            <Skeleton className="h-48 rounded-xl" />
          </div>
        ) : repos.isError ? (
          <ErrorState error={repos.error} onRetry={() => void repos.refetch()} />
        ) : active.length === 0 ? (
          <EmptyState
            icon={FolderGit2}
            title="No repositories connected"
            description={
              canConnect
                ? installations.length
                  ? 'Add the repositories this project uses: web, API, mobile…'
                  : 'Connect GitHub first, then add the repositories this project uses.'
                : 'Your project manager or tech lead connects repositories.'
            }
            action={
              canConnect && installations.length ? (
                <Button onClick={() => setAdding(true)}>
                  <Plus /> Add repository
                </Button>
              ) : undefined
            }
          />
        ) : (
          <ul className="grid gap-3 lg:grid-cols-2">
            {active.map((repo) => (
              <RepositoryCard
                key={repo.id}
                repo={repo}
                onEdit={() => setEditing(repo)}
                syncing={sync.isPending && sync.variables === repo.id}
                onSync={() =>
                  sync.mutate(repo.id, {
                    onSuccess: () => toast.success(`Checking ${repo.label} for anything missed.`),
                    onError: (error) => toast.error(errorMessage(error)),
                  })
                }
                onDisconnect={() => setRemoving(repo)}
              />
            ))}
          </ul>
        )}
        {disconnected.length ? (
          <details className="rounded-xl border p-4">
            <summary className="cursor-pointer text-sm font-medium">
              Disconnected ({disconnected.length})
            </summary>
            <ul className="mt-3 grid gap-3 lg:grid-cols-2">
              {disconnected.map((repo) => (
                <RepositoryCard
                  key={repo.id}
                  repo={repo}
                  syncing={false}
                  onEdit={() => undefined}
                  onSync={() => undefined}
                  onDisconnect={() => undefined}
                />
              ))}
            </ul>
          </details>
        ) : null}
      </section>

      <Suggestions projectId={project.id} />

      <RecentCommits projectId={project.id} />

      {adding ? <ConnectRepoDialog projectId={project.id} open onOpenChange={setAdding} /> : null}
      {editing ? (
        <EditRepoDialog
          projectId={project.id}
          repo={editing}
          open
          onOpenChange={(open) => !open && setEditing(null)}
        />
      ) : null}
      <ConfirmDialog
        open={Boolean(removing)}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Disconnect ${removing?.label ?? 'this repository'}?`}
        description="Teevrakarya stops following it. Links already on requests stay, read-only. You can connect it again later."
        confirmLabel="Disconnect"
        destructive
        onConfirm={async () => {
          if (!removing) return;
          await disconnect.mutateAsync(removing.id);
          toast.success(`${removing.label} disconnected.`);
        }}
      />
    </div>
  );
}
