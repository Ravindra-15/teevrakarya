import { BRANCH_PATTERN, type RepositoryDto } from '@teevrakarya/shared';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Field } from '@/components/common/Field';
import { FormAlert } from '@/components/common/FormAlert';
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
import { errorMessage } from '@/lib/errors';
import { parseTags } from './code-text';
import { useUpdateRepo } from './queries';

export function EditRepoDialog({
  projectId,
  repo,
  open,
  onOpenChange,
}: {
  projectId: string;
  repo: RepositoryDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const update = useUpdateRepo(projectId);
  const [label, setLabel] = useState(repo.label);
  const [tags, setTags] = useState(repo.techTags.join(', '));
  const [doneBranch, setDoneBranch] = useState(repo.doneBranch);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  async function save() {
    const next: Record<string, string> = {};
    if (!label.trim() || label.trim().length > 40) next.label = 'Use 1 to 40 characters.';
    if (!BRANCH_PATTERN.test(doneBranch.trim()))
      next.doneBranch = 'Use a valid branch name, for example main.';
    setErrors(next);
    if (Object.keys(next).length) return;
    setFormError(null);
    try {
      await update.mutateAsync({
        repositoryId: repo.id,
        input: { label: label.trim(), techTags: parseTags(tags), doneBranch: doneBranch.trim() },
      });
      toast.success('Repository updated.');
      onOpenChange(false);
    } catch (error) {
      setFormError(errorMessage(error));
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Edit {repo.label}</DialogTitle>
          <DialogDescription>{repo.fullName}</DialogDescription>
        </DialogHeader>
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save();
          }}
        >
          <Field id="edit-repo-label" label="Name" error={errors.label}>
            {(control) => (
              <Input
                {...control}
                value={label}
                maxLength={40}
                onChange={(event) => setLabel(event.target.value)}
              />
            )}
          </Field>
          <Field id="edit-repo-tags" label="Tech stack" optional description="Comma-separated.">
            {(control) => (
              <Input {...control} value={tags} onChange={(event) => setTags(event.target.value)} />
            )}
          </Field>
          <Field
            id="edit-repo-branch"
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
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={update.isPending}>
              {update.isPending ? <Loader2 className="animate-spin" /> : null}
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
