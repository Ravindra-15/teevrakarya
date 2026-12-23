import { zodResolver } from '@hookform/resolvers/zod';
import { createProjectSchema, type WorkspaceSummaryDto } from '@teevrakarya/shared';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { Field } from '@/components/common/Field';
import { FormAlert } from '@/components/common/FormAlert';
import { NativeSelect } from '@/components/common/NativeSelect';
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
import { Textarea } from '@/components/ui/textarea';
import { useCurrentUser } from '@/features/auth/use-auth';
import { applyFieldErrors, errorMessage } from '@/lib/errors';
import { useCreateProject } from './queries';

const formSchema = createProjectSchema.extend({
  workspaceId: z.string().min(1, { error: 'Choose a workspace' }),
});
type Values = z.infer<typeof formSchema>;

export function CreateProjectDialog({
  open,
  onOpenChange,
  workspaces,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Workspaces where the user is owner or admin. */
  workspaces: WorkspaceSummaryDto[];
}) {
  const user = useCurrentUser();
  const navigate = useNavigate();
  const create = useCreateProject();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    resolver: zodResolver(formSchema),
    defaultValues: { workspaceId: workspaces[0]?.id ?? '', name: '', description: '' },
  });

  function close(next: boolean) {
    if (!next) {
      reset();
      setFormError(null);
    }
    onOpenChange(next);
  }

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const project = await create.mutateAsync(values);
      toast.success(`${project.name} is ready. Invite your team and client next.`);
      close(false);
      void navigate(`/app/projects/${project.id}`);
    } catch (error) {
      if (!applyFieldErrors(error, setError, ['name', 'description']))
        setFormError(errorMessage(error));
    }
  });

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>
            One project per client product. You will be its project manager.
          </DialogDescription>
        </DialogHeader>
        {!user.emailVerified ? (
          <FormAlert tone="info">
            Verify your email first. Use the link we sent to {user.email}.
          </FormAlert>
        ) : (
          <form
            id="create-project"
            onSubmit={(event) => void onSubmit(event)}
            noValidate
            className="grid gap-5"
          >
            {formError ? <FormAlert>{formError}</FormAlert> : null}
            {workspaces.length > 1 ? (
              <Field id="project-workspace" label="Workspace" error={errors.workspaceId?.message}>
                {(field) => (
                  <NativeSelect {...field} {...register('workspaceId')}>
                    {workspaces.map((workspace) => (
                      <option key={workspace.id} value={workspace.id}>
                        {workspace.name}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </Field>
            ) : null}
            <Field id="project-name" label="Project name" error={errors.name?.message}>
              {(field) => (
                <Input autoFocus placeholder="Acme web app" {...field} {...register('name')} />
              )}
            </Field>
            <Field
              id="project-description"
              label="Description"
              optional
              error={errors.description?.message}
            >
              {(field) => (
                <Textarea
                  rows={3}
                  placeholder="What are you building for this client?"
                  {...field}
                  {...register('description')}
                />
              )}
            </Field>
          </form>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="create-project"
            disabled={isSubmitting || !user.emailVerified}
          >
            {isSubmitting ? <Loader2 className="animate-spin" /> : null}
            Create project
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
