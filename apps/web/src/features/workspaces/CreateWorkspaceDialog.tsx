import { zodResolver } from '@hookform/resolvers/zod';
import { INDIA_ONLY_MESSAGE, indianMobileSchema, workspaceNameSchema } from '@teevrakarya/shared';
import { Loader2 } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { Field } from '@/components/common/Field';
import { FormAlert } from '@/components/common/FormAlert';
import { IndianPhoneInput } from '@/components/common/PhoneInputs';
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
import { useAuth, useCurrentUser } from '@/features/auth/use-auth';
import { api } from '@/lib/api';
import { applyFieldErrors, errorMessage } from '@/lib/errors';
import type { UserDto } from '@teevrakarya/shared';
import { useCreateWorkspace } from './queries';

export function CreateWorkspaceDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const user = useCurrentUser();
  const { setUser } = useAuth();
  const navigate = useNavigate();
  const create = useCreateWorkspace();
  const [formError, setFormError] = useState<string | null>(null);
  // Creating a workspace makes you an agency: invited users must add an Indian mobile first.
  const needsPhone = user.accountType !== 'agency';

  const schema = useMemo(
    () =>
      z.object({ name: workspaceNameSchema, phone: z.string() }).superRefine((values, ctx) => {
        if (!needsPhone) return;
        const result = indianMobileSchema.safeParse(values.phone);
        if (!result.success)
          ctx.addIssue({
            code: 'custom',
            path: ['phone'],
            message: result.error.issues[0]?.message ?? 'Check this number',
          });
      }),
    [needsPhone],
  );
  type Values = z.infer<typeof schema>;

  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({ resolver: zodResolver(schema), defaultValues: { name: '', phone: '' } });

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
      const workspace = await create.mutateAsync({
        name: values.name,
        ...(needsPhone ? { phone: values.phone } : {}),
      });
      if (needsPhone) {
        const me = await api<{ user: UserDto }>('/me');
        setUser(me.user);
      }
      toast.success(`${workspace.name} is ready.`);
      close(false);
      void navigate(`/app/workspaces/${workspace.id}`);
    } catch (error) {
      if (!applyFieldErrors(error, setError, ['name', 'phone'])) setFormError(errorMessage(error));
    }
  });

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Create a workspace</DialogTitle>
          <DialogDescription>
            A workspace is your agency account. You can invite your team and clients to its
            projects.
          </DialogDescription>
        </DialogHeader>
        {!user.emailVerified ? (
          <FormAlert tone="info">
            Verify your email first. Use the link we sent to {user.email}.
          </FormAlert>
        ) : (
          <form
            id="create-workspace"
            onSubmit={(event) => void onSubmit(event)}
            noValidate
            className="grid gap-5"
          >
            {formError ? <FormAlert>{formError}</FormAlert> : null}
            <Field id="workspace-name" label="Agency name" error={errors.name?.message}>
              {(field) => (
                <Input autoFocus autoComplete="organization" {...field} {...register('name')} />
              )}
            </Field>
            {needsPhone ? (
              <Field
                id="workspace-phone"
                label="Your Indian mobile number"
                error={errors.phone?.message}
                description={
                  errors.phone?.message === INDIA_ONLY_MESSAGE
                    ? undefined
                    : 'Agencies are India-only for now, so we need an Indian mobile number.'
                }
              >
                {(field) => <IndianPhoneInput {...field} {...register('phone')} />}
              </Field>
            ) : null}
          </form>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="create-workspace"
            disabled={isSubmitting || !user.emailVerified}
          >
            {isSubmitting ? <Loader2 className="animate-spin" /> : null}
            Create workspace
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
