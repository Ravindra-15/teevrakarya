import {
  PRIVACY_NOTICE_VERSION,
  normalizeInternationalPhone,
  normalizeTimeZone,
  type InviteRegisterInput,
  type NormalizedPhone,
} from '@teevrakarya/shared';
import { withTransaction } from '../db/connect';
import { conflict, isDuplicateKeyError } from '../lib/errors';
import { hashPassword } from '../lib/password';
import type { InviteDoc } from '../models/invite.model';
import { User, type UserDoc } from '../models/user.model';
import type { WorkspaceDoc } from '../models/workspace.model';
import { recordAudit } from './audit';
import { acceptInviteForUser, findPendingInvite } from './invites';
import type { RequestMeta } from './types';
import { createWorkspaceRecords } from './workspaces';

export const emailTakenError = () =>
  conflict('EMAIL_TAKEN', 'An account with this email already exists. Try signing in.', {
    fieldErrors: { email: 'An account with this email already exists.' },
  });

export interface AgencyAccountInput {
  name: string;
  email: string;
  agencyName: string;
  /** Already validated as an Indian mobile in E.164. */
  phoneE164: string;
  passwordHash: string | null;
  googleId: string | null;
  emailVerified: boolean;
  timezone?: string;
}

/** Direct sign-up: user + agency workspace + owner membership, all or nothing. */
export async function createAgencyAccount(
  input: AgencyAccountInput,
  meta: RequestMeta,
): Promise<{ user: UserDoc; workspace: WorkspaceDoc }> {
  try {
    return await withTransaction(async (session) => {
      const user = new User({
        name: input.name,
        email: input.email,
        passwordHash: input.passwordHash,
        googleId: input.googleId,
        emailVerifiedAt: input.emailVerified ? new Date() : null,
        phoneE164: input.phoneE164,
        country: 'IN',
        timezone: normalizeTimeZone(input.timezone),
        accountType: 'agency',
        consentAt: new Date(),
        consentVersion: PRIVACY_NOTICE_VERSION,
      });
      await user.save({ session });
      await recordAudit(
        {
          actorId: user._id,
          action: 'user.registered',
          targetType: 'user',
          targetId: user._id,
          after: {
            name: user.name,
            email: user.email,
            accountType: 'agency',
            method: input.googleId ? 'google' : 'password',
            consentVersion: PRIVACY_NOTICE_VERSION,
          },
          meta,
        },
        session,
      );
      const workspace = await createWorkspaceRecords({
        name: input.agencyName,
        ownerId: user._id,
        meta,
        session,
      });
      return { user, workspace };
    });
  } catch (error) {
    if (isDuplicateKeyError(error, 'email') || isDuplicateKeyError(error, 'googleId'))
      throw emailTakenError();
    throw error;
  }
}

export interface InvitedAccountInput {
  name: string;
  passwordHash: string | null;
  googleId: string | null;
  phone: NormalizedPhone | null;
  timezone: string;
}

/**
 * Sign-up from an invite: any country, email taken from the invite (and therefore verified),
 * and the invite is accepted in the same transaction.
 */
export async function createInvitedAccount(
  invite: InviteDoc,
  input: InvitedAccountInput,
  meta: RequestMeta,
): Promise<{ user: UserDoc; projectId: string }> {
  try {
    return await withTransaction(async (session) => {
      const user = new User({
        name: input.name,
        email: invite.email,
        passwordHash: input.passwordHash,
        googleId: input.googleId,
        emailVerifiedAt: new Date(),
        phoneE164: input.phone?.e164 ?? null,
        country: input.phone?.country ?? null,
        timezone: normalizeTimeZone(input.timezone),
        accountType: 'invited',
        consentAt: new Date(),
        consentVersion: PRIVACY_NOTICE_VERSION,
      });
      await user.save({ session });
      await recordAudit(
        {
          actorId: user._id,
          action: 'user.registered',
          targetType: 'user',
          targetId: user._id,
          after: {
            name: user.name,
            email: user.email,
            accountType: 'invited',
            method: input.googleId ? 'google' : 'password',
            consentVersion: PRIVACY_NOTICE_VERSION,
          },
          meta,
        },
        session,
      );
      const projectId = await acceptInviteForUser(invite, user, meta, session);
      return { user, projectId };
    });
  } catch (error) {
    if (isDuplicateKeyError(error, 'email') || isDuplicateKeyError(error, 'googleId')) {
      throw accountExistsError();
    }
    throw error;
  }
}

const accountExistsError = () =>
  conflict('ACCOUNT_EXISTS', 'You already have an account. Sign in to accept this invite.');

/** "Create account" on the invite page. India rules do not apply to invited people. */
export async function registerWithInvite(
  token: string,
  input: InviteRegisterInput,
  meta: RequestMeta,
): Promise<{ user: UserDoc; projectId: string }> {
  const invite = await findPendingInvite(token);
  if (await User.exists({ email: invite.email })) throw accountExistsError();
  const phone = input.phone ? normalizeInternationalPhone(input.phone) : null;
  return createInvitedAccount(
    invite,
    {
      name: input.name,
      passwordHash: await hashPassword(input.password),
      googleId: null,
      phone,
      timezone: input.timezone,
    },
    meta,
  );
}
