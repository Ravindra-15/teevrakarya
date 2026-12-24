import { zodResolver } from '@hookform/resolvers/zod';
import {
  agencyProfileFormSchema,
  changePasswordSchema,
  formatPhone,
  invitedProfileFormSchema,
  type ChangePasswordInput,
  type UserDto,
} from '@teevrakarya/shared';
import { useMutation } from '@tanstack/react-query';
import {
  BadgeCheck,
  BellRing,
  Download,
  KeyRound,
  Loader2,
  LogOut,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { Link, useNavigate } from 'react-router';
import { toast } from 'sonner';
import type { z } from 'zod';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Field } from '@/components/common/Field';
import { FormAlert } from '@/components/common/FormAlert';
import { PasswordChecklist } from '@/components/common/PasswordChecklist';
import { PasswordInput } from '@/components/common/PasswordInput';
import { IndianPhoneInput, InternationalPhoneInput } from '@/components/common/PhoneInputs';
import { PageHeader } from '@/components/common/States';
import { TimezoneSelect } from '@/components/common/TimezoneSelect';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useAuth, useCurrentUser } from '@/features/auth/use-auth';
import { useFormatters } from '@/hooks/use-formatters';
import { usePageTitle } from '@/hooks/use-page-title';
import { api, apiDownload } from '@/lib/api';
import { McpTokensCard } from './McpTokensCard';
import { applyFieldErrors, errorMessage, isApiError } from '@/lib/errors';

export function AccountPage() {
  usePageTitle('Account');
  const user = useCurrentUser();
  return (
    <div className="grid gap-8">
      <PageHeader title="Account" description="Your profile, sign-in security and personal data." />
      <Tabs defaultValue="profile" className="gap-6">
        <TabsList className="w-full sm:w-auto">
          <TabsTrigger value="profile">Profile</TabsTrigger>
          <TabsTrigger value="security">Security</TabsTrigger>
          <TabsTrigger value="assistants">AI assistants</TabsTrigger>
          <TabsTrigger value="privacy">Privacy &amp; data</TabsTrigger>
        </TabsList>
        <TabsContent value="profile" className="grid gap-6">
          {/* Remount when the saved profile changes so the form starts from the latest values. */}
          <ProfileForm key={`${user.id}-${user.phone ?? ''}-${user.timezone}`} user={user} />
          <NotificationsCard user={user} />
        </TabsContent>
        <TabsContent value="security" className="grid gap-6">
          <PasswordCard user={user} />
          <SessionsCard />
        </TabsContent>
        <TabsContent value="assistants" className="grid gap-6">
          <McpTokensCard />
        </TabsContent>
        <TabsContent value="privacy" className="grid gap-6">
          <PrivacyCard user={user} />
        </TabsContent>
      </Tabs>
    </div>
  );
}

type ProfileValues = z.infer<typeof invitedProfileFormSchema>;

function ProfileForm({ user }: { user: UserDto }) {
  const { setUser } = useAuth();
  const isAgency = user.accountType === 'agency';
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting, isDirty },
  } = useForm<ProfileValues>({
    resolver: zodResolver(isAgency ? agencyProfileFormSchema : invitedProfileFormSchema),
    defaultValues: {
      name: user.name,
      phone: isAgency ? (user.phone?.replace(/^\+91/, '') ?? '') : (user.phone ?? ''),
      timezone: user.timezone,
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    try {
      const { user: updated } = await api<{ user: UserDto }>('/me', {
        method: 'PATCH',
        body: { name: values.name, timezone: values.timezone, phone: values.phone ?? '' },
      });
      setUser(updated);
      toast.success('Profile saved.');
    } catch (error) {
      if (!applyFieldErrors(error, setError, ['name', 'phone', 'timezone']))
        toast.error(errorMessage(error));
    }
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Profile</CardTitle>
        <CardDescription>
          {isAgency
            ? 'Agency accounts use an Indian mobile number.'
            : 'You joined by invite, so any country works.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={(event) => void onSubmit(event)} noValidate className="grid max-w-xl gap-5">
          <div className="grid gap-2">
            <span className="text-sm font-medium">Email</span>
            <p className="flex flex-wrap items-center gap-2 text-sm">
              {user.email}
              {user.emailVerified ? (
                <Badge className="bg-success-soft text-success">
                  <BadgeCheck /> Verified
                </Badge>
              ) : (
                <Badge variant="outline">Not verified</Badge>
              )}
            </p>
          </div>
          <Field id="profile-name" label="Name" error={errors.name?.message}>
            {(field) => <Input autoComplete="name" {...field} {...register('name')} />}
          </Field>
          {isAgency ? (
            <Field id="profile-phone" label="Mobile number" error={errors.phone?.message}>
              {(field) => <IndianPhoneInput {...field} {...register('phone')} />}
            </Field>
          ) : (
            <Field id="profile-phone" label="Phone" optional error={errors.phone?.message}>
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
          )}
          <Field
            id="profile-timezone"
            label="Timezone"
            error={errors.timezone?.message}
            description="All dates and times use this timezone."
          >
            {(field) => <TimezoneSelect {...field} {...register('timezone')} />}
          </Field>
          <div>
            <Button type="submit" disabled={isSubmitting || !isDirty}>
              {isSubmitting ? <Loader2 className="animate-spin" /> : null}
              Save profile
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}

/** In-app notifications are always on; emails can be turned off. */
function NotificationsCard({ user }: { user: UserDto }) {
  const { setUser } = useAuth();
  const save = useMutation({
    mutationFn: (emailNotifications: boolean) =>
      api<{ user: UserDto }>('/me', { method: 'PATCH', body: { emailNotifications } }),
    onSuccess: ({ user: updated }) => {
      setUser(updated);
      toast.success(
        updated.emailNotifications ? 'Notification emails are on.' : 'Notification emails are off.',
      );
    },
    onError: (error) => toast.error(errorMessage(error)),
  });
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <BellRing className="size-5" aria-hidden="true" /> Notifications
        </CardTitle>
        <CardDescription>
          You always see notifications in the app. Emails cover the important moments: being
          assigned, requests waiting for you, finished or reopened work, and new comments.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <label className="flex items-start gap-3 text-sm">
          <Checkbox
            checked={user.emailNotifications}
            disabled={save.isPending}
            onCheckedChange={(checked) => save.mutate(checked === true)}
            className="mt-0.5"
          />
          <span>
            <span className="font-medium">Email me about work I’m part of</span>
            <span className="block text-muted-foreground">Sent to {user.email}.</span>
          </span>
        </label>
      </CardContent>
    </Card>
  );
}

function PasswordCard({ user }: { user: UserDto }) {
  const sendLink = useMutation({
    mutationFn: () =>
      api('/auth/forgot-password', { method: 'POST', body: { email: user.email }, auth: false }),
    onSuccess: () => toast.success(`We emailed a link to ${user.email}.`),
    onError: (error) => toast.error(errorMessage(error)),
  });
  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ChangePasswordInput>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: '', newPassword: '' },
  });
  const newPassword = useWatch({ control, name: 'newPassword' });

  const onSubmit = handleSubmit(async (values) => {
    try {
      await api('/me/change-password', { method: 'POST', body: values });
      reset();
      toast.success('Password changed. Your other devices were signed out.');
    } catch (error) {
      if (!applyFieldErrors(error, setError, ['currentPassword', 'newPassword']))
        toast.error(errorMessage(error));
    }
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <KeyRound className="size-5" aria-hidden="true" /> Password
        </CardTitle>
        <CardDescription>
          {user.hasGoogle ? 'Google sign-in is connected. ' : ''}
          {user.hasPassword
            ? 'Changing it signs you out on every other device.'
            : 'You sign in with Google. You can also set a password.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {user.hasPassword ? (
          <form
            onSubmit={(event) => void onSubmit(event)}
            noValidate
            className="grid max-w-xl gap-5"
          >
            <Field
              id="current-password"
              label="Current password"
              error={errors.currentPassword?.message}
            >
              {(field) => (
                <PasswordInput
                  autoComplete="current-password"
                  {...field}
                  {...register('currentPassword')}
                />
              )}
            </Field>
            <Field id="new-password" label="New password" error={errors.newPassword?.message}>
              {(field) => (
                <div className="grid gap-3">
                  <PasswordInput
                    autoComplete="new-password"
                    {...field}
                    {...register('newPassword')}
                  />
                  <PasswordChecklist password={newPassword} />
                </div>
              )}
            </Field>
            <div>
              <Button type="submit" disabled={isSubmitting}>
                {isSubmitting ? <Loader2 className="animate-spin" /> : null}
                Change password
              </Button>
            </div>
          </form>
        ) : (
          <Button variant="outline" onClick={() => sendLink.mutate()} disabled={sendLink.isPending}>
            {sendLink.isPending ? <Loader2 className="animate-spin" /> : null}
            Email me a link to set a password
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

function SessionsCard() {
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState(false);
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <LogOut className="size-5" aria-hidden="true" /> Signed-in devices
        </CardTitle>
        <CardDescription>
          Lost a phone or used a shared computer? Sign out everywhere, including here.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <Button variant="outline" onClick={() => setConfirming(true)}>
          Sign out everywhere
        </Button>
      </CardContent>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Sign out on every device?"
        description="Every session ends now, including this one. You will need to sign in again."
        confirmLabel="Sign out everywhere"
        onConfirm={async () => {
          await api('/me/logout-all', { method: 'POST' });
          await signOut();
          void navigate('/sign-in', { replace: true });
        }}
      />
    </Card>
  );
}

function PrivacyCard({ user }: { user: UserDto }) {
  const { date } = useFormatters();
  const [deleting, setDeleting] = useState(false);
  const download = useMutation({
    mutationFn: () =>
      apiDownload(
        '/me/export',
        `teevrakarya-my-data-${new Date().toISOString().slice(0, 10)}.json`,
      ),
    onError: (error) => toast.error(errorMessage(error)),
  });

  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>Your consent</CardTitle>
          <CardDescription>
            You agreed to the privacy notice (version {user.consentVersion}) on{' '}
            {date(user.consentAt)}.{' '}
            <Link to="/privacy" className="font-medium text-primary underline underline-offset-4">
              Read it again
            </Link>
          </CardDescription>
        </CardHeader>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Download className="size-5" aria-hidden="true" /> Download your data
          </CardTitle>
          <CardDescription>
            A JSON file with your profile, roles, sessions, invites you sent and your activity.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="outline" onClick={() => download.mutate()} disabled={download.isPending}>
            {download.isPending ? <Loader2 className="animate-spin" /> : <Download />}
            Download my data
          </Button>
        </CardContent>
      </Card>
      <Card className="border-destructive/40">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-destructive">
            <ShieldAlert className="size-5" aria-hidden="true" /> Delete account
          </CardTitle>
          <CardDescription>
            Removes your name, email and phone{user.phone ? ` (${formatPhone(user.phone)})` : ''}.
            Your past work stays in projects as “Deleted user”. This cannot be undone.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button variant="destructive" onClick={() => setDeleting(true)}>
            <Trash2 /> Delete my account
          </Button>
        </CardContent>
      </Card>
      <DeleteAccountDialog user={user} open={deleting} onOpenChange={setDeleting} />
    </>
  );
}

interface DeleteValues {
  confirmEmail: string;
  password: string;
}

function DeleteAccountDialog({
  user,
  open,
  onOpenChange,
}: {
  user: UserDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { signOut } = useAuth();
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);
  const [blocking, setBlocking] = useState<{ id: string; name: string }[]>([]);
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<DeleteValues>({ defaultValues: { confirmEmail: '', password: '' } });

  function close(next: boolean) {
    if (!next) {
      reset();
      setFormError(null);
      setBlocking([]);
    }
    onOpenChange(next);
  }

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    setBlocking([]);
    if (values.confirmEmail.trim().toLowerCase() !== user.email) {
      setError('confirmEmail', { message: 'Type your email exactly as shown.' });
      return;
    }
    if (user.hasPassword && !values.password) {
      setError('password', { message: 'Enter your password.' });
      return;
    }
    try {
      await api('/me/delete', {
        method: 'POST',
        body: {
          confirmEmail: values.confirmEmail.trim(),
          ...(user.hasPassword ? { password: values.password } : {}),
        },
      });
      await signOut();
      toast.success('Your account was deleted.');
      void navigate('/', { replace: true });
    } catch (error) {
      if (isApiError(error, 'TRANSFER_OWNERSHIP_REQUIRED')) {
        const workspaces = (error.details?.workspaces ?? []) as { id: string; name: string }[];
        setBlocking(workspaces);
        setFormError(error.message);
      } else if (!applyFieldErrors(error, setError, ['confirmEmail', 'password'])) {
        setFormError(errorMessage(error));
      }
    }
  });

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Delete your account?</DialogTitle>
          <DialogDescription>
            Type <span className="font-medium text-foreground">{user.email}</span> to confirm.
          </DialogDescription>
        </DialogHeader>
        <form
          id="delete-account"
          onSubmit={(event) => void onSubmit(event)}
          noValidate
          className="grid gap-5"
        >
          {formError ? (
            <FormAlert>
              {formError}
              {blocking.length ? (
                <span className="mt-2 flex flex-wrap gap-2">
                  {blocking.map((workspace) => (
                    <Link
                      key={workspace.id}
                      to={`/app/workspaces/${workspace.id}`}
                      className="font-medium underline"
                      onClick={() => close(false)}
                    >
                      Open {workspace.name}
                    </Link>
                  ))}
                </span>
              ) : null}
            </FormAlert>
          ) : null}
          <Field id="confirm-email" label="Your email" error={errors.confirmEmail?.message}>
            {(field) => (
              <Input type="email" autoComplete="off" {...field} {...register('confirmEmail')} />
            )}
          </Field>
          {user.hasPassword ? (
            <Field id="delete-password" label="Password" error={errors.password?.message}>
              {(field) => (
                <PasswordInput
                  autoComplete="current-password"
                  {...field}
                  {...register('password')}
                />
              )}
            </Field>
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            Keep my account
          </Button>
          <Button type="submit" form="delete-account" variant="destructive" disabled={isSubmitting}>
            {isSubmitting ? <Loader2 className="animate-spin" /> : null}
            Delete account
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
