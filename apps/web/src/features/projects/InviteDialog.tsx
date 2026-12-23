import { zodResolver } from '@hookform/resolvers/zod';
import {
  PROJECT_ROLE_DESCRIPTIONS,
  PROJECT_ROLE_LABELS,
  createInviteSchema,
  isClientRole,
  type CreateInviteInput,
  type ProjectDto,
} from '@teevrakarya/shared';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useCurrentUser } from '@/features/auth/use-auth';
import { applyFieldErrors, errorMessage } from '@/lib/errors';
import { useCreateInvite } from './queries';

export function InviteDialog({
  project,
  open,
  onOpenChange,
}: {
  project: ProjectDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const user = useCurrentUser();
  const invite = useCreateInvite(project.id);
  const [formError, setFormError] = useState<string | null>(null);
  // Only the roles this person may invite (the server checks the same rule).
  const roles = project.invitableRoles;

  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<CreateInviteInput>({
    resolver: zodResolver(createInviteSchema),
    defaultValues: { email: '', role: roles.includes('client_owner') ? 'client_owner' : roles[0] },
  });
  const role = useWatch({ control, name: 'role' });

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
      await invite.mutateAsync(values);
      toast.success(`Invite sent to ${values.email}.`);
      close(false);
    } catch (error) {
      if (!applyFieldErrors(error, setError, ['email', 'role'])) setFormError(errorMessage(error));
    }
  });

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Invite to {project.name}</DialogTitle>
          <DialogDescription>
            The link works once, only for this email, and expires in 7 days. People can join from
            any country.
          </DialogDescription>
        </DialogHeader>
        {!user.emailVerified ? (
          <FormAlert tone="info">Verify your email before inviting people.</FormAlert>
        ) : (
          <form
            id="invite-form"
            onSubmit={(event) => void onSubmit(event)}
            noValidate
            className="grid gap-5"
          >
            {formError ? <FormAlert>{formError}</FormAlert> : null}
            <Field id="invite-email" label="Email" error={errors.email?.message}>
              {(field) => (
                <Input
                  type="email"
                  autoFocus
                  autoComplete="off"
                  placeholder="name@company.com"
                  {...field}
                  {...register('email')}
                />
              )}
            </Field>
            <Field
              id="invite-role"
              label="Role"
              error={errors.role?.message}
              description={role ? PROJECT_ROLE_DESCRIPTIONS[role] : undefined}
            >
              {(field) => (
                <Controller
                  control={control}
                  name="role"
                  render={({ field: select }) => (
                    <Select value={select.value} onValueChange={select.onChange}>
                      <SelectTrigger {...field} className="w-full">
                        <SelectValue placeholder="Choose a role" />
                      </SelectTrigger>
                      <SelectContent>
                        {roles.map((option) => (
                          <SelectItem key={option} value={option}>
                            {PROJECT_ROLE_LABELS[option]}
                            <span className="text-muted-foreground">
                              {' '}
                              · {isClientRole(option) ? 'Client' : 'Team'}
                            </span>
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  )}
                />
              )}
            </Field>
          </form>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button type="submit" form="invite-form" disabled={isSubmitting || !user.emailVerified}>
            {isSubmitting ? <Loader2 className="animate-spin" /> : null}
            Send invite
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
