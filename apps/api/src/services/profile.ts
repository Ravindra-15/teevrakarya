import {
  INDIA_ONLY_MESSAGE,
  normalizeIndianMobile,
  normalizeInternationalPhone,
  normalizeTimeZone,
  type UpdateProfileInput,
} from '@teevrakarya/shared';
import { badRequest } from '../lib/errors';
import type { UserDoc } from '../models/user.model';
import { recordAudit } from './audit';
import type { RequestMeta } from './types';

const FOREIGN_NUMBER = /^\+(?!91)/;

export function createProfileService() {
  return {
    /**
     * Agency accounts must keep a valid Indian mobile. Invited people can use any
     * country's number or remove it. The audit log records which fields changed,
     * not the personal values themselves.
     */
    async update(user: UserDoc, input: UpdateProfileInput, meta: RequestMeta): Promise<UserDoc> {
      const changed: string[] = [];

      if (input.name !== undefined && input.name !== user.name) {
        user.name = input.name;
        changed.push('name');
      }

      if (input.timezone !== undefined) {
        const timezone = normalizeTimeZone(input.timezone);
        if (timezone !== user.timezone) {
          user.timezone = timezone;
          changed.push('timezone');
        }
      }

      if (input.phone !== undefined) {
        if (user.accountType === 'agency') {
          const e164 = normalizeIndianMobile(input.phone);
          if (!e164) {
            const foreign = FOREIGN_NUMBER.test(input.phone.replace(/[\s().-]/g, ''));
            const message = foreign
              ? INDIA_ONLY_MESSAGE
              : 'Enter a valid 10-digit Indian mobile number.';
            throw badRequest(foreign ? 'INDIA_ONLY' : 'VALIDATION_ERROR', message, {
              fieldErrors: { phone: message },
            });
          }
          if (e164 !== user.phoneE164) {
            user.phoneE164 = e164;
            changed.push('phone');
          }
        } else if (input.phone === '') {
          if (user.phoneE164) {
            user.phoneE164 = null;
            user.country = null;
            changed.push('phone');
          }
        } else {
          const parsed = normalizeInternationalPhone(input.phone);
          if (!parsed) {
            const message =
              'Enter a valid number with its country code, for example +971 50 123 4567.';
            throw badRequest('VALIDATION_ERROR', message, { fieldErrors: { phone: message } });
          }
          if (parsed.e164 !== user.phoneE164) {
            user.phoneE164 = parsed.e164;
            user.country = parsed.country;
            changed.push('phone');
          }
        }
      }

      if (
        input.emailNotifications !== undefined &&
        input.emailNotifications !== user.emailNotifications
      ) {
        user.emailNotifications = input.emailNotifications;
        changed.push('emailNotifications');
      }

      if (changed.length > 0) {
        await user.save();
        await recordAudit({
          actorId: user._id,
          action: 'user.profile_updated',
          targetType: 'user',
          targetId: user._id,
          after: { fields: changed },
          meta,
        });
      }
      return user;
    },
  };
}

export type ProfileService = ReturnType<typeof createProfileService>;
