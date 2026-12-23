import { zodResolver } from '@hookform/resolvers/zod';
import {
  INDIA_ONLY_MESSAGE,
  consentSchema,
  indianMobileSchema,
  nameSchema,
  optionalPhoneSchema,
  timezoneSchema,
  workspaceNameSchema,
  type AuthResponse,
} from '@teevrakarya/shared';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Link, Navigate, useNavigate } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { ConsentField } from '@/components/common/ConsentField';
import { Field } from '@/components/common/Field';
import { FormAlert } from '@/components/common/FormAlert';
import { IndianPhoneInput, InternationalPhoneInput } from '@/components/common/PhoneInputs';
import { TimezoneSelect } from '@/components/common/TimezoneSelect';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { usePageTitle } from '@/hooks/use-page-title';
import { api } from '@/lib/api';
import { applyFieldErrors, errorMessage } from '@/lib/errors';
import { browserTimeZone } from '@/lib/navigation';
import { AuthLayout } from './AuthLayout';
import { clearPendingGoogle, readPendingGoogle, type PendingGoogle } from './google';
import { useAuth } from './use-auth';

/**
 * One form for both cases, validated by mode:
 * agencies need an agency name and an Indian mobile; invited people pick a timezone and may skip the phone.
 */
const profileSchema = z
  .object({
    mode: z.enum(['agency', 'invite']),
    name: nameSchema,
    agencyName: z.string(),
    phone: z.string(),
    timezone: timezoneSchema,
    consent: consentSchema,
  })
  .superRefine((values, ctx) => {
    const issue = (
      path: 'agencyName' | 'phone',
      result: { success: boolean; error?: { issues: { message: string }[] } },
    ) => {
      if (!result.success)
        ctx.addIssue({
          code: 'custom',
          path: [path],
          message: result.error?.issues[0]?.message ?? 'Check this field',
        });
    };
    if (values.mode === 'agency') {
      issue('agencyName', workspaceNameSchema.safeParse(values.agencyName));
      issue('phone', indianMobileSchema.safeParse(values.phone));
    } else {
      issue('phone', optionalPhoneSchema.safeParse(values.phone));
    }
  });
type ProfileForm = z.infer<typeof profileSchema>;

export function CompleteProfilePage() {
  usePageTitle('Finish setting up');
  const [pending] = useState<PendingGoogle | null>(readPendingGoogle);
  if (!pending) return <Navigate to="/sign-in" replace />;
  return <CompleteProfileForm pending={pending} />;
}

function CompleteProfileForm({ pending }: { pending: PendingGoogle }) {
  const { setSession } = useAuth();
  const navigate = useNavigate();
  const [formError, setFormError] = useState<string | null>(null);
  const isAgency = pending.mode === 'agency';

  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<ProfileForm>({
    resolver: zodResolver(profileSchema),
    mode: 'onTouched',
    defaultValues: {
      mode: pending.mode,
      name: pending.profile.name,
      agencyName: '',
      phone: '',
      timezone: isAgency ? 'Asia/Kolkata' : browserTimeZone(),
      consent: false,
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    const body = isAgency
      ? {
          mode: 'agency',
          pendingToken: pending.pendingToken,
          name: values.name,
          agencyName: values.agencyName,
          phone: values.phone,
          timezone: values.timezone,
          consent: values.consent,
        }
      : {
          mode: 'invite',
          pendingToken: pending.pendingToken,
          inviteToken: pending.inviteToken,
          name: values.name,
          timezone: values.timezone,
          consent: values.consent,
          ...(values.phone ? { phone: values.phone } : {}),
        };
    try {
      const session = await api<AuthResponse & { projectId?: string }>('/auth/google/complete', {
        method: 'POST',
        body,
        auth: false,
      });
      clearPendingGoogle();
      setSession(session);
      toast.success('Your account is ready.');
      void navigate(session.projectId ? `/app/projects/${session.projectId}` : '/app/projects', {
        replace: true,
      });
    } catch (error) {
      if (
        !applyFieldErrors(error, setError, ['name', 'agencyName', 'phone', 'timezone', 'consent'])
      )
        setFormError(errorMessage(error));
    }
  });

  return (
    <AuthLayout
      title="Finish setting up"
      description={`Signed in with Google as ${pending.profile.email}. A few details and you are in.`}
      footer={
        <Link
          to="/sign-in"
          onClick={clearPendingGoogle}
          className="font-medium text-primary underline-offset-4 hover:underline"
        >
          Use a different account
        </Link>
      }
    >
      <form onSubmit={(event) => void onSubmit(event)} noValidate className="grid gap-5">
        {formError ? <FormAlert>{formError}</FormAlert> : null}
        <Field id="name" label="Your name" error={errors.name?.message}>
          {(field) => <Input autoComplete="name" {...field} {...register('name')} />}
        </Field>

        {isAgency ? (
          <>
            <Field id="agencyName" label="Agency name" error={errors.agencyName?.message}>
              {(field) => (
                <Input autoComplete="organization" {...field} {...register('agencyName')} />
              )}
            </Field>
            <Field
              id="phone"
              label="Mobile number"
              error={
                errors.phone?.message === INDIA_ONLY_MESSAGE ? undefined : errors.phone?.message
              }
              description="Indian mobile number."
            >
              {(field) => <IndianPhoneInput {...field} {...register('phone')} />}
            </Field>
            {errors.phone?.message === INDIA_ONLY_MESSAGE ? (
              <FormAlert tone="info" title="India only for now">
                {INDIA_ONLY_MESSAGE}
              </FormAlert>
            ) : null}
          </>
        ) : (
          <>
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
          </>
        )}

        <ConsentField control={control} name="consent" error={errors.consent?.message} />

        <Button type="submit" size="lg" disabled={isSubmitting} className="w-full">
          {isSubmitting ? <Loader2 className="animate-spin" /> : null}
          {isAgency ? 'Create workspace' : 'Join the project'}
        </Button>
      </form>
    </AuthLayout>
  );
}
