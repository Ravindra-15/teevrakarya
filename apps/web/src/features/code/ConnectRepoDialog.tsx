import { BRANCH_PATTERN, type AvailableRepoDto } from '@teevrakarya/shared';
import { Check, Loader2, Lock, Search } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Field } from '@/components/common/Field';
import { FormAlert } from '@/components/common/FormAlert';
import { ErrorState } from '@/components/common/States';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { errorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { parseTags } from './code-text';
import { useAvailableRepos, useConnectRepo } from './queries';

/** Pick one of the repositories the GitHub app can see, then name it for this project. */
export function ConnectRepoDialog({
  projectId,
  open,
  onOpenChange,
}: {
  projectId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const available = useAvailableRepos(projectId, open);
  const connect = useConnectRepo(projectId);
  const [search, setSearch] = useState('');
  const [chosen, setChosen] = useState<AvailableRepoDto | null>(null);
  const [label, setLabel] = useState('');
  const [tags, setTags] = useState('');
  const [doneBranch, setDoneBranch] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const repos = (available.data ?? []).filter((repo) =>
    repo.fullName.toLowerCase().includes(search.trim().toLowerCase()),
  );

  function choose(repo: AvailableRepoDto) {
    setChosen(repo);
    setLabel(repo.fullName.split('/')[1] ?? repo.fullName);
    setDoneBranch(repo.defaultBranch);
    setErrors({});
  }

  async function submit() {
    if (!chosen) return;
    const next: Record<string, string> = {};
    if (!label.trim() || label.trim().length > 40) next.label = 'Use 1 to 40 characters.';
    if (!BRANCH_PATTERN.test(doneBranch.trim()))
      next.doneBranch = 'Use a valid branch name, for example main.';
    setErrors(next);
    if (Object.keys(next).length) return;
    setFormError(null);
    try {
      const repo = await connect.mutateAsync({
        installationId: chosen.installationId,
        githubRepoId: chosen.githubRepoId,
        label: label.trim(),
        techTags: parseTags(tags),
        doneBranch: doneBranch.trim(),
      });
      toast.success(`${repo.label} connected. Importing recent history…`);
      onOpenChange(false);
    } catch (error) {
      setFormError(errorMessage(error));
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{chosen ? `Connect ${chosen.fullName}` : 'Add a repository'}</DialogTitle>
          <DialogDescription>
            {chosen
              ? 'Give it a short name your team recognises. Pull requests merged into the done branch finish requests.'
              : 'Repositories the Teevrakarya app can read. Add more on GitHub in the app’s settings.'}
          </DialogDescription>
        </DialogHeader>

        {formError ? <FormAlert>{formError}</FormAlert> : null}

        {!chosen ? (
          <div className="grid gap-3">
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden="true"
              />
              <Input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search repositories"
                aria-label="Search repositories"
                className="pl-9"
              />
            </div>
            {available.isPending ? (
              <div className="grid gap-2" role="status" aria-label="Loading repositories">
                {[0, 1, 2].map((row) => (
                  <Skeleton key={row} className="h-12 w-full" />
                ))}
              </div>
            ) : available.isError ? (
              <ErrorState error={available.error} onRetry={() => void available.refetch()} />
            ) : repos.length === 0 ? (
              <p className="rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
                {search
                  ? 'No repository matches that search.'
                  : 'The app cannot see any repositories yet.'}
              </p>
            ) : (
              <ul className="grid max-h-80 gap-1 overflow-y-auto" aria-label="Repositories">
                {repos.map((repo) => {
                  const taken = repo.connectedTo !== null;
                  return (
                    <li key={repo.githubRepoId}>
                      <button
                        type="button"
                        disabled={taken}
                        onClick={() => choose(repo)}
                        className={cn(
                          'flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left text-sm transition-colors',
                          'focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none',
                          taken ? 'cursor-not-allowed opacity-60' : 'hover:bg-accent',
                        )}
                      >
                        <span className="min-w-0 flex-1 truncate font-medium">{repo.fullName}</span>
                        {repo.private ? (
                          <Lock
                            className="size-3.5 shrink-0 text-muted-foreground"
                            aria-label="Private"
                          />
                        ) : null}
                        {repo.connectedTo === 'this' ? (
                          <Badge variant="secondary" className="gap-1">
                            <Check aria-hidden="true" /> Connected
                          </Badge>
                        ) : repo.connectedTo === 'other' ? (
                          <Badge variant="outline">In another project</Badge>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ) : (
          <form
            className="grid gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <Field
              id="repo-label"
              label="Name"
              error={errors.label}
              description="For example Web app, API or Mobile."
            >
              {(control) => (
                <Input
                  {...control}
                  value={label}
                  maxLength={40}
                  onChange={(event) => setLabel(event.target.value)}
                />
              )}
            </Field>
            <Field
              id="repo-tags"
              label="Tech stack"
              optional
              description="Comma-separated, for example React, Vite."
            >
              {(control) => (
                <Input
                  {...control}
                  value={tags}
                  onChange={(event) => setTags(event.target.value)}
                />
              )}
            </Field>
            <Field
              id="repo-branch"
              label="Done branch"
              error={errors.doneBranch}
              description="A pull request merged into this branch finishes its requests."
            >
              {(control) => (
                <Input
                  {...control}
                  value={doneBranch}
                  onChange={(event) => setDoneBranch(event.target.value)}
                />
              )}
            </Field>
            <DialogFooter>
              <Button type="button" variant="ghost" onClick={() => setChosen(null)}>
                Back
              </Button>
              <Button type="submit" disabled={connect.isPending}>
                {connect.isPending ? <Loader2 className="animate-spin" /> : null}
                Connect repository
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
