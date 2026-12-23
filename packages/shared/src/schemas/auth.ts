import { z } from 'zod';
import { PASSWORD_MAX_LENGTH } from '../password';
import {
  consentSchema,
  emailSchema,
  indianMobileSchema,
  nameSchema,
  optionalPhoneSchema,
  passwordSchema,
  timezoneSchema,
  tokenSchema,
  workspaceNameSchema,
} from './common';

/** Direct sign-up creates an agency workspace, so the India rules apply. */
export const registerSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  agencyName: workspaceNameSchema,
  phone: indianMobileSchema,
  password: passwordSchema,
  consent: consentSchema,
  timezone: timezoneSchema.optional(),
});
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({
  email: emailSchema,
  password: z
    .string({ error: 'Enter your password' })
    .min(1, { error: 'Enter your password' })
    .max(PASSWORD_MAX_LENGTH, { error: 'Email or password is incorrect' }),
});
export type LoginInput = z.infer<typeof loginSchema>;

export const forgotPasswordSchema = z.object({ email: emailSchema });
export type ForgotPasswordInput = z.infer<typeof forgotPasswordSchema>;

export const resetPasswordSchema = z.object({ token: tokenSchema, password: passwordSchema });
export type ResetPasswordInput = z.infer<typeof resetPasswordSchema>;

export const verifyEmailSchema = z.object({ token: tokenSchema });

const googleTokenSchema = z.string().min(20).max(5000);

export const googleSignInSchema = z.object({
  credential: googleTokenSchema,
  inviteToken: tokenSchema.optional(),
});
export type GoogleSignInInput = z.infer<typeof googleSignInSchema>;

/** Profile step after Google login. Agencies need an Indian mobile; invited people do not. */
export const googleCompleteAgencySchema = z.object({
  mode: z.literal('agency'),
  pendingToken: googleTokenSchema,
  name: nameSchema,
  agencyName: workspaceNameSchema,
  phone: indianMobileSchema,
  timezone: timezoneSchema.optional(),
  consent: consentSchema,
});

export const googleCompleteInviteSchema = z.object({
  mode: z.literal('invite'),
  pendingToken: googleTokenSchema,
  inviteToken: tokenSchema,
  name: nameSchema,
  phone: optionalPhoneSchema,
  timezone: timezoneSchema,
  consent: consentSchema,
});

export const googleCompleteSchema = z.discriminatedUnion('mode', [
  googleCompleteAgencySchema,
  googleCompleteInviteSchema,
]);
export type GoogleCompleteInput = z.infer<typeof googleCompleteSchema>;

/** Sign-up from an invite link. Any country; the email comes from the invite itself. */
export const inviteRegisterSchema = z.object({
  name: nameSchema,
  password: passwordSchema,
  phone: optionalPhoneSchema,
  timezone: timezoneSchema,
  consent: consentSchema,
});
export type InviteRegisterInput = z.infer<typeof inviteRegisterSchema>;
