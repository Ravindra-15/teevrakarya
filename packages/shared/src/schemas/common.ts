import { z } from 'zod';
import { INDIA_ONLY_MESSAGE } from '../constants';
import { isValidTimeZone } from '../format';
import { PASSWORD_MAX_LENGTH, PASSWORD_RULE_MESSAGE, isStrongPassword } from '../password';
import { isIndianMobile, isInternationalPhone } from '../phone';

export const emailSchema = z
  .string({ error: 'Enter your email address' })
  .trim()
  .toLowerCase()
  .max(254, { error: 'Email is too long' })
  .pipe(z.email({ error: 'Enter a valid email address' }));

export const nameSchema = z
  .string({ error: 'Enter your name' })
  .trim()
  .min(2, { error: 'Enter at least 2 characters' })
  .max(80, { error: 'Use 80 characters or fewer' });

export const passwordSchema = z
  .string({ error: 'Enter a password' })
  .max(PASSWORD_MAX_LENGTH, { error: `Use ${PASSWORD_MAX_LENGTH} characters or fewer` })
  .refine(isStrongPassword, { error: PASSWORD_RULE_MESSAGE });

/** Single-use tokens from emailed links are 43-character base64url strings. */
export const tokenSchema = z
  .string({ error: 'This link is not valid' })
  .trim()
  .regex(/^[A-Za-z0-9_-]{20,200}$/, { error: 'This link is not valid' });

export const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, { error: 'Not found' });

export const timezoneSchema = z
  .string({ error: 'Choose your timezone' })
  .trim()
  .refine(isValidTimeZone, { error: 'Choose a valid timezone' });

export const consentSchema = z
  .boolean({ error: 'Please accept the privacy notice to continue' })
  .refine((value) => value, { error: 'Please accept the privacy notice to continue' });

const FOREIGN_PREFIX = /^\+(?!91)/;

/** Workspace creators (agencies) must use an Indian mobile number. */
export const indianMobileSchema = z
  .string({ error: 'Enter your mobile number' })
  .trim()
  .min(1, { error: 'Enter your mobile number' })
  .superRefine((value, ctx) => {
    if (isIndianMobile(value)) return;
    const foreign = FOREIGN_PREFIX.test(value.replace(/[\s().-]/g, ''));
    ctx.addIssue({
      code: 'custom',
      message: foreign
        ? INDIA_ONLY_MESSAGE
        : 'Enter a valid 10-digit Indian mobile number (it starts with 6, 7, 8 or 9).',
    });
  });

/** Invited people may add a phone from any country, or leave it empty. */
export const optionalPhoneSchema = z
  .string()
  .trim()
  .max(24, { error: 'That number is too long' })
  .refine((value) => value === '' || isInternationalPhone(value), {
    error: 'Enter a valid number with its country code, for example +971 50 123 4567',
  })
  .optional();

export const workspaceNameSchema = z
  .string({ error: 'Enter a name' })
  .trim()
  .min(2, { error: 'Enter at least 2 characters' })
  .max(80, { error: 'Use 80 characters or fewer' });
