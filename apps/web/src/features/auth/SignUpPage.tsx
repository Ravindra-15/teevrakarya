import { zodResolver } from '@hookform/resolvers/zod';
import {
  INDIA_ONLY_MESSAGE,
  registerSchema,
  type AuthResponse,
  type RegisterInput,
} from '@teevrakarya/shared';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { ConsentField } from '@/components/common/ConsentField';
import { Field } from '@/components/common/Field';
import { FormAlert } from '@/components/common/FormAlert';
import { PasswordChecklist } from '@/components/common/PasswordChecklist';
import { PasswordInput } from '@/components/common/PasswordInput';
import { IndianPhoneInput } from '@/components/common/PhoneInputs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { usePageTitle } from '@/hooks/use-page-title';
import { api } from '@/lib/api';
import { applyFieldErrors, errorMessage } from '@/lib/errors';
import { AuthLayout, OrDivider } from './AuthLayout';
import { GoogleButton } from './GoogleButton';
import { googleEnabled } from './google';
import { useAuth } from './use-auth';
import { useGoogleSignIn } from './use-google-sign-in';

const FIELDS = ['name', 'email', 'agencyName', 'phone', 'password', 'consent'] as const;

export function SignUpPage() {
  usePageTitle('Create your agency workspace');
  const { setSession } = useAuth();
  const navigate = useNavigate();
  const onGoogle = useGoogleSignIn({ next: '/app/projects' });
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RegisterInput>({
    resolver: zodResolver(registerSchema),
    mode: 'onTouched',
    defaultValues: {
      name: '',
      email: '',
      agencyName: '',
      phone: '',
      password: '',
      consent: false,
      timezone: 'Asia/Kolkata',
    },
  });
  const password = useWatch({ control, name: 'password' });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const session = await api<AuthResponse>('/auth/register', {
        method: 'POST',
        body: values,
        auth: false,
      });
      setSession(session);
      toast.success('Welcome to Teevrakarya!', {
        description: `We sent a verification link to ${session.user.email}.`,
      });
      void navigate('/app/projects', { replace: true });
    } catch (error) {
      if (!applyFieldErrors(error, setError, FIELDS)) setFormError(errorMessage(error));
    }
  });

  const indiaOnly = errors.phone?.message === INDIA_ONLY_MESSAGE;

  return (
    <AuthLayout
      title="Create your agency workspace"
      description="For software agencies and freelancers in India. Your clients and team can join from anywhere."
      footer={
        <>
          Already have an account?{' '}
          <Link
            to="/sign-in"
            className="font-medium text-primary underline-offset-4 hover:underline"
          >
            Sign in
          </Link>
        </>
      }
    >
      {googleEnabled ? (
        <>
          <GoogleButton
            onCredential={(credential) => void onGoogle(credential)}
            text="signup_with"
          />
          <OrDivider />
        </>
      ) : null}

      <form onSubmit={(event) => void onSubmit(event)} noValidate className="grid gap-5">
        {formError ? <FormAlert>{formError}</FormAlert> : null}

        <div className="grid gap-5 sm:grid-cols-2">
          <Field id="name" label="Your name" error={errors.name?.message}>
            {(control) => <Input autoComplete="name" {...control} {...register('name')} />}
          </Field>
          <Field id="agencyName" label="Agency name" error={errors.agencyName?.message}>
            {(control) => (
              <Input autoComplete="organization" {...control} {...register('agencyName')} />
            )}
          </Field>
        </div>

        <Field id="email" label="Work email" error={errors.email?.message}>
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

        <Field
          id="phone"
          label="Mobile number"
          error={indiaOnly ? undefined : errors.phone?.message}
          description="Indian mobile number. We use it only for account security."
        >
          {(control) => <IndianPhoneInput {...control} {...register('phone')} />}
        </Field>
        {indiaOnly ? (
          <FormAlert tone="info" title="India only for now">
            {INDIA_ONLY_MESSAGE}{' '}
            <Link to="/india-only" className="font-medium underline underline-offset-4">
              Learn more
            </Link>
          </FormAlert>
        ) : null}

        <Field id="password" label="Password" error={errors.password?.message}>
          {(control) => (
            <div className="grid gap-3">
              <PasswordInput autoComplete="new-password" {...control} {...register('password')} />
              <PasswordChecklist password={password} />
            </div>
          )}
        </Field>

        <ConsentField control={control} name="consent" error={errors.consent?.message} />

        <Button type="submit" size="lg" disabled={isSubmitting} className="w-full">
          {isSubmitting ? <Loader2 className="animate-spin" /> : null}
          Create workspace
        </Button>
        <p className="text-center text-sm text-muted-foreground">
          Invited by an agency? Open the link in your invite email instead.
        </p>
      </form>
    </AuthLayout>
  );
}
