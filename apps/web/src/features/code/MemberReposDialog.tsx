import type { ProjectMemberDto, RepositoryDto } from '@teevrakarya/shared';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { FormAlert } from '@/components/common/FormAlert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { errorMessage } from '@/lib/errors';
import { useSetMemberRepos } from './queries';

/** Limit a developer to some repositories. Nothing ticked means all of them. */
export function MemberReposDialog({
  projectId,
  member,
  repositories,
  onOpenChange,
}: {
  projectId: string;
  member: ProjectMemberDto;
  repositories: RepositoryDto[];
  onOpenChange: (open: boolean) => void;
}) {
  const save = useSetMemberRepos(projectId);
  const [selected, setSelected] = useState<string[]>(member.repoIds ?? []);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    setError(null);
    try {
      await save.mutateAsync({ userId: member.userId, repoIds: selected });
      toast.success(
        selected.length
          ? `${member.name} now works on ${selected.length} ${selected.length === 1 ? 'repository' : 'repositories'}.`
          : `${member.name} works on every repository.`,
      );
      onOpenChange(false);
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Repositories for {member.name}</DialogTitle>
          <DialogDescription>
            Developers see code only from the repositories ticked here. Leave everything unticked
            for all of them.
          </DialogDescription>
        </DialogHeader>
        {error ? <FormAlert>{error}</FormAlert> : null}
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <fieldset className="grid gap-2">
            <legend className="sr-only">Repositories</legend>
            {repositories.map((repo) => {
              const id = `member-repo-${repo.id}`;
              return (
                <div
                  key={repo.id}
                  className="flex items-center gap-3 rounded-lg border px-3 py-2.5"
                >
                  <Checkbox
                    id={id}
                    checked={selected.includes(repo.id)}
                    onCheckedChange={(checked) =>
                      setSelected((current) =>
                        checked === true
                          ? [...current, repo.id]
                          : current.filter((value) => value !== repo.id),
                      )
                    }
                  />
                  <Label htmlFor={id} className="grid flex-1 gap-0.5 font-normal">
                    <span className="font-medium">{repo.label}</span>
                    <span className="text-xs text-muted-foreground">{repo.fullName}</span>
                  </Label>
                </div>
              );
            })}
          </fieldset>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? <Loader2 className="animate-spin" /> : null}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
