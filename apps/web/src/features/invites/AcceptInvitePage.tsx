import { zodResolver } from '@hookform/resolvers/zod';
import {
  PROJECT_ROLE_DESCRIPTIONS,
  inviteRegisterSchema,
  type AcceptInviteResponse,
  type AuthResponse,
  type InvitePreviewDto,
  type InviteRegisterInput,
} from '@teevrakarya/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Loader2, MailX } from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { RoleBadge } from '@/components/common/Badges';
import { ConsentField } from '@/components/common/ConsentField';
import { Field } from '@/components/common/Field';
import { FormAlert } from '@/components/common/FormAlert';
import { PasswordChecklist } from '@/components/common/PasswordChecklist';
import { PasswordInput } from '@/components/common/PasswordInput';
import { InternationalPhoneInput } from '@/components/common/PhoneInputs';
import { TimezoneSelect } from '@/components/common/TimezoneSelect';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { AuthLayout, OrDivider } from '@/features/auth/AuthLayout';
import { GoogleButton } from '@/features/auth/GoogleButton';
import { googleEnabled } from '@/features/auth/google';
import { useAuth } from '@/features/auth/use-auth';
import { useGoogleSignIn } from '@/features/auth/use-google-sign-in';
import { useFormatters } from '@/hooks/use-formatters';
import { usePageTitle } from '@/hooks/use-page-title';
import { api } from '@/lib/api';
import { applyFieldErrors, errorMessage, isApiError } from '@/lib/errors';
import { browserTimeZone } from '@/lib/navigation';

export function AcceptInvitePage() {
  usePageTitle('Join a project');
  const { token = '' } = useParams();
  const preview = useQuery({
    queryKey: ['invite', token],
    queryFn: () =>
      api<{ invite: InvitePreviewDto }>(`/invites/${token}`, { auth: false }).then(
        (res) => res.invite,
      ),
    retry: false,
    staleTime: Infinity,
  });

  if (preview.isPending) {
    return (
      <AuthLayout title="Opening your invite…">
        <div className="grid gap-4" role="status" aria-label="Loading invite">
          <Skeleton className="h-28 w-full" />
          <Skeleton className="h-10 w-full" />
          <Skeleton className="h-10 w-full" />
        </div>
      </AuthLayout>
    );
  }

  if (preview.isError) {
    return (
      <AuthLayout title="This invite can't be used">
        <Card>
          <CardContent className="flex flex-col items-center gap-4 py-10 text-center">
            <MailX className="size-10 text-muted-foreground" aria-hidden="true" />
            <p className="text-muted-foreground">{errorMessage(preview.error)}</p>
            <p className="text-sm text-muted-foreground">
              Ask the person who invited you to send a new invite.
            </p>
            <Button asChild variant="outline">
              <Link to="/">Go to the home page</Link>
            </Button>
          </CardContent>
        </Card>
      </AuthLayout>
    );
  }

  return <InviteDetails token={token} invite={preview.data} />;
}

function InviteSummary({ invite }: { invite: InvitePreviewDto }) {
  const { date } = useFormatters();
  return (
    <Card className="mb-6 gap-3 py-5">
      <CardContent className="space-y-3 px-5">
        <p className="text-sm text-muted-foreground">
          <span className="font-medium text-foreground">{invite.invitedByName}</span> invited you to{' '}
          <span className="font-medium text-foreground">{invite.projectName}</span> at{' '}
          {invite.workspaceName}.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          <RoleBadge role={invite.role} />
          <span className="text-sm text-muted-foreground">
            {PROJECT_ROLE_DESCRIPTIONS[invite.role]}
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          Sent to {invite.emailMasked} · works until {date(invite.expiresAt)}
        </p>
      </CardContent>
    </Card>
  );
}

function InviteDetails({ token, invite }: { token: string; invite: InvitePreviewDto }) {
  const { status, user, signOut } = useAuth();
  const navigate = useNavigate();
  const onGoogle = useGoogleSignIn({ inviteToken: token, next: `/invite/${token}` });

  const accept = useMutation({
    mutationFn: () => api<AcceptInviteResponse>(`/invites/${token}/accept`, { method: 'POST' }),
    onSuccess: ({ projectId }) => {
      toast.success(`You joined ${invite.projectName}.`);
      void navigate(`/app/projects/${projectId}`, { replace: true });
    },
  });

  let body;
  if (status === 'authenticated' && user) {
    const mismatch = isApiError(accept.error, 'INVITE_EMAIL_MISMATCH');
    body = (
      <div className="grid gap-4">
        <p className="text-sm text-muted-foreground">
          Signed in as <span className="font-medium text-foreground">{user.email}</span>.
        </p>
        {accept.isError ? <FormAlert>{errorMessage(accept.error)}</FormAlert> : null}
        {mismatch ? (
          <Button variant="outline" size="lg" onClick={() => void signOut()}>
            Sign out and use the invited email
          </Button>
        ) : (
          <Button size="lg" onClick={() => accept.mutate()} disabled={accept.isPending}>
            {accept.isPending ? <Loader2 className="animate-spin" /> : null}
            Accept invite
          </Button>
        )}
      </div>
    );
  } else if (invite.accountExists) {
    body = (
      <div className="grid gap-4">
        <p className="text-sm text-muted-foreground">
          You already have a Teevrakarya account with this email.
        </p>
        <Button asChild size="lg">
          <Link to={`/sign-in?next=${encodeURIComponent(`/invite/${token}`)}`}>
            Sign in to accept
          </Link>
        </Button>
        {googleEnabled ? (
          <GoogleButton onCredential={(credential) => void onGoogle(credential)} />
        ) : null}
      </div>
    );
  } else {
    body = (
      <>
        {googleEnabled ? (
          <>
            <GoogleButton onCredential={(credential) => void onGoogle(credential)} />
            <OrDivider />
          </>
        ) : null}
        <InviteRegisterForm token={token} />
      </>
    );
  }

  return (
    <AuthLayout
      title={`Join ${invite.projectName}`}
      description="Track progress, send feedback and see what is done."
    >
      <InviteSummary invite={invite} />
      {body}
    </AuthLayout>
  );
}

const FIELDS = ['name', 'password', 'phone', 'timezone', 'consent'] as const;

function InviteRegisterForm({ token }: { token: string }) {
  const { setSession } = useAuth();
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<InviteRegisterInput>({
    resolver: zodResolver(inviteRegisterSchema),
    mode: 'onTouched',
    defaultValues: {
      name: '',
      password: '',
      phone: '',
      timezone: browserTimeZone(),
      consent: false,
    },
  });
  const password = useWatch({ control, name: 'password' });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const body = { ...values, phone: values.phone ? values.phone : undefined };
      const session = await api<AuthResponse & { projectId: string }>(
        `/invites/${token}/register`,
        {
          method: 'POST',
          body,
          auth: false,
        },
      );
      setSession(session);
      toast.success('Welcome to Teevrakarya!');
      void navigate(`/app/projects/${session.projectId}`, { replace: true });
    } catch (error) {
      if (!applyFieldErrors(error, setError, FIELDS)) setFormError(errorMessage(error));
    }
  });

  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate className="grid gap-5">
      {formError ? <FormAlert>{formError}</FormAlert> : null}
      <Field id="name" label="Your name" error={errors.name?.message}>
        {(field) => <Input autoComplete="name" {...field} {...register('name')} />}
      </Field>
      <Field id="password" label="Create a password" error={errors.password?.message}>
        {(field) => (
          <div className="grid gap-3">
            <PasswordInput autoComplete="new-password" {...field} {...register('password')} />
            <PasswordChecklist password={password} />
          </div>
        )}
      </Field>
      <Field
        id="phone"
        label="Phone"
        optional
        error={errors.phone?.message}
        description="Any country. Include the country code."
      >
        {(field) => (
          <Controller
            control={control}
            name="phone"
            render={({ field: phone }) => (
              <InternationalPhoneInput
                {...field}
                value={phone.value}
                onChange={phone.onChange}
                onBlur={phone.onBlur}
              />
            )}
          />
        )}
      </Field>
      <Field
        id="timezone"
        label="Your timezone"
        error={errors.timezone?.message}
        description="Dates and times will show in this timezone."
      >
        {(field) => <TimezoneSelect {...field} {...register('timezone')} />}
      </Field>
      <ConsentField control={control} name="consent" error={errors.consent?.message} />
      <Button type="submit" size="lg" disabled={isSubmitting} className="w-full">
        {isSubmitting ? <Loader2 className="animate-spin" /> : null}
        Create account and join
      </Button>
    </form>
  );
}
