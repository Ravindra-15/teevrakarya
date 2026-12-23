import { zodResolver } from '@hookform/resolvers/zod';
import {
  forgotPasswordSchema,
  passwordSchema,
  type ForgotPasswordInput,
} from '@teevrakarya/shared';
import { Loader2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { Link } from 'react-router';
import { z } from 'zod';
import { Field } from '@/components/common/Field';
import { FormAlert } from '@/components/common/FormAlert';
import { PasswordChecklist } from '@/components/common/PasswordChecklist';
import { PasswordInput } from '@/components/common/PasswordInput';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { usePageTitle } from '@/hooks/use-page-title';
import { api } from '@/lib/api';
import { errorMessage, isApiError } from '@/lib/errors';
import { stripTokenFromUrl } from '@/lib/navigation';
import { AuthLayout } from './AuthLayout';

export function ForgotPasswordPage() {
  usePageTitle('Reset your password');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ForgotPasswordInput>({
    resolver: zodResolver(forgotPasswordSchema),
    defaultValues: { email: '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      await api('/auth/forgot-password', { method: 'POST', body: values, auth: false });
      setSentTo(values.email);
    } catch (error) {
      setFormError(errorMessage(error));
    }
  });

  return (
    <AuthLayout
      title="Reset your password"
      description="Enter your email and we will send you a link to choose a new password."
      footer={
        <Link to="/sign-in" className="font-medium text-primary underline-offset-4 hover:underline">
          Back to sign in
        </Link>
      }
    >
      {sentTo ? (
        <FormAlert tone="success" title="Check your email">
          If an account exists for {sentTo}, we sent a reset link. It works once and expires in 1
          hour.
        </FormAlert>
      ) : (
        <form onSubmit={(event) => void onSubmit(event)} noValidate className="grid gap-5">
          {formError ? <FormAlert>{formError}</FormAlert> : null}
          <Field id="email" label="Email" error={errors.email?.message}>
            {(control) => (
              <Input type="email" autoComplete="email" {...control} {...register('email')} />
            )}
          </Field>
          <Button type="submit" size="lg" disabled={isSubmitting} className="w-full">
            {isSubmitting ? <Loader2 className="animate-spin" /> : null}
            Send reset link
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}

const resetFormSchema = z
  .object({ password: passwordSchema, confirm: z.string() })
  .refine((values) => values.password === values.confirm, {
    error: 'The passwords do not match',
    path: ['confirm'],
  });
type ResetForm = z.infer<typeof resetFormSchema>;

export function ResetPasswordPage() {
  usePageTitle('Choose a new password');
  const [token] = useState(() => new URLSearchParams(window.location.search).get('token') ?? '');
  const [done, setDone] = useState(false);
  const [linkProblem, setLinkProblem] = useState<string | null>(
    token ? null : 'This reset link is incomplete.',
  );
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    stripTokenFromUrl();
  }, []);

  const {
    register,
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ResetForm>({
    resolver: zodResolver(resetFormSchema),
    defaultValues: { password: '', confirm: '' },
  });
  const password = useWatch({ control, name: 'password' });

  const onSubmit = handleSubmit(async ({ password: newPassword }) => {
    setFormError(null);
    try {
      await api('/auth/reset-password', {
        method: 'POST',
        body: { token, password: newPassword },
        auth: false,
      });
      setDone(true);
    } catch (error) {
      if (
        isApiError(error, 'LINK_INVALID', 'LINK_EXPIRED', 'VALIDATION_ERROR') &&
        !error.fieldErrors.password
      ) {
        setLinkProblem(error.message);
      } else {
        setFormError(errorMessage(error));
      }
    }
  });

  return (
    <AuthLayout
      title="Choose a new password"
      description="After this, you will be signed out on every device."
    >
      {done ? (
        <div className="grid gap-5">
          <FormAlert tone="success" title="Password updated">
            Sign in with your new password.
          </FormAlert>
          <Button asChild size="lg">
            <Link to="/sign-in">Sign in</Link>
          </Button>
        </div>
      ) : linkProblem ? (
        <div className="grid gap-5">
          <FormAlert title="We can't use this link">{linkProblem}</FormAlert>
          <Button asChild variant="outline" size="lg">
            <Link to="/forgot-password">Send a new link</Link>
          </Button>
        </div>
      ) : (
        <form onSubmit={(event) => void onSubmit(event)} noValidate className="grid gap-5">
          {formError ? <FormAlert>{formError}</FormAlert> : null}
          <Field id="password" label="New password" error={errors.password?.message}>
            {(field) => (
              <div className="grid gap-3">
                <PasswordInput autoComplete="new-password" {...field} {...register('password')} />
                <PasswordChecklist password={password} />
              </div>
            )}
          </Field>
          <Field id="confirm" label="Type it again" error={errors.confirm?.message}>
            {(field) => (
              <PasswordInput autoComplete="new-password" {...field} {...register('confirm')} />
            )}
          </Field>
          <Button type="submit" size="lg" disabled={isSubmitting} className="w-full">
            {isSubmitting ? <Loader2 className="animate-spin" /> : null}
            Update password
          </Button>
        </form>
      )}
    </AuthLayout>
  );
}
