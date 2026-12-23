import { zodResolver } from '@hookform/resolvers/zod';
import { loginSchema, type AuthResponse, type LoginInput } from '@teevrakarya/shared';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { Field } from '@/components/common/Field';
import { FormAlert } from '@/components/common/FormAlert';
import { PasswordInput } from '@/components/common/PasswordInput';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { usePageTitle } from '@/hooks/use-page-title';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { safeNextPath } from '@/lib/navigation';
import { AuthLayout, OrDivider } from './AuthLayout';
import { GoogleButton } from './GoogleButton';
import { googleEnabled } from './google';
import { useAuth } from './use-auth';
import { useGoogleSignIn } from './use-google-sign-in';

export function SignInPage() {
  usePageTitle('Sign in');
  const { setSession } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const next = params.get('next');
  const onGoogle = useGoogleSignIn({ next });
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const session = await api<AuthResponse>('/auth/login', {
        method: 'POST',
        body: values,
        auth: false,
      });
      setSession(session);
      void navigate(safeNextPath(next), { replace: true });
    } catch (error) {
      setFormError(errorMessage(error));
    }
  });

  return (
    <AuthLayout
      title="Welcome back"
      description="Sign in to see your projects and what changed."
      footer={
        <>
          New agency?{' '}
          <Link
            to="/sign-up"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Create a workspace
          </Link>
        </>
      }
    >
      {googleEnabled ? (
        <>
          <GoogleButton
            onCredential={(credential) => void onGoogle(credential)}
            text="signin_with"
          />
          <OrDivider />
        </>
      ) : null}
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="grid gap-5">
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        <Field id="email" label="Email" error={errors.email?.message}>
          {(control) => (
            <Input
              type="email"
              autoComplete="email"
              inputMode="email"
              {...control}
              {...register('email')}
            />
          )}
        </Field>
        <Field id="password" label="Password" error={errors.password?.message}>
          {(control) => (
            <PasswordInput autoComplete="current-password" {...control} {...register('password')} />
          )}
        </Field>
        <div className="-mt-2 flex justify-end">
          <Link
            to="/forgot-password"
            className="text-sm font-medium text-primary underline-offset-4 hover:underline"
          >
            Forgot password?
          </Link>
        </div>
        <Button type="submit" size="lg" disabled={isSubmitting} className="w-full">
          {isSubmitting ? <Loader2 className="animate-spin" /> : null}
          Sign in
        </Button>
      </form>
    </AuthLayout>
  );
}
