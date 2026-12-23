import {
  normalizeIndianMobile,
  normalizeInternationalPhone,
  type GoogleCompleteInput,
  type GoogleSignInInput,
} from '@teevrakarya/shared';
import type { Env } from '../config/env';
import { AppError, badRequest, conflict, forbidden, unauthorized } from '../lib/errors';
import { signPendingGoogleSignup, verifyPendingGoogleSignup } from '../lib/jwt';
import { User, type UserDoc } from '../models/user.model';
import { createAgencyAccount, createInvitedAccount } from './accounts';
import { logSecurityEvent, recordAudit } from './audit';
import type { Realtime } from '../realtime/types';
import type { GoogleProfile, GoogleVerifier } from './google-verifier';
import { findPendingInvite } from './invites';
import type { RequestMeta } from './types';

export type GoogleSignInResult =
  | { kind: 'signed_in'; user: UserDoc }
  | {
      kind: 'needs_profile';
      pendingToken: string;
      mode: 'agency' | 'invite';
      profile: { name: string; email: string };
    };

export function createGoogleAuthService({
  env,
  verifier,
  realtime,
}: {
  env: Env;
  verifier: GoogleVerifier | null;
  realtime: Realtime;
}) {
  function requireVerifier(): GoogleVerifier {
    if (!verifier)
      throw new AppError(503, 'GOOGLE_NOT_CONFIGURED', 'Google sign-in is not set up yet.');
    return verifier;
  }

  async function verifyCredential(credential: string, meta: RequestMeta): Promise<GoogleProfile> {
    let profile: GoogleProfile;
    try {
      profile = await requireVerifier().verify(credential);
    } catch (error) {
      if (error instanceof AppError) throw error;
      await logSecurityEvent('google.token_invalid', { meta });
      throw unauthorized('GOOGLE_TOKEN_INVALID', 'Google sign-in failed. Please try again.');
    }
    if (!profile.emailVerified) {
      throw unauthorized('GOOGLE_TOKEN_INVALID', 'Please verify your Google email address first.');
    }
    return profile;
  }

  async function assertInviteMatches(inviteToken: string, email: string, meta: RequestMeta) {
    const invite = await findPendingInvite(inviteToken);
    if (invite.email !== email) {
      await logSecurityEvent('invite.email_mismatch', {
        meta,
        details: { inviteId: invite.id, via: 'google' },
      });
      throw forbidden(
        'This invite was sent to a different email. Use the Google account for the invited address.',
        'INVITE_EMAIL_MISMATCH',
      );
    }
    return invite;
  }

  return {
    /**
     * Existing users are signed in (and their Google ID linked by verified email).
     * New users get a short-lived pending token: nothing is stored until they give consent.
     */
    async signIn(input: GoogleSignInInput, meta: RequestMeta): Promise<GoogleSignInResult> {
      const profile = await verifyCredential(input.credential, meta);
      const user =
        (await User.findOne({ googleId: profile.sub, deletedAt: null })) ??
        (await User.findOne({ email: profile.email, deletedAt: null }));

      if (user) {
        const linking = !user.googleId;
        user.googleId ??= profile.sub;
        user.emailVerifiedAt ??= new Date();
        user.failedLoginCount = 0;
        user.lockedUntil = null;
        user.lastLoginAt = new Date();
        await user.save();
        if (linking) {
          await recordAudit({
            actorId: user._id,
            action: 'user.google_linked',
            targetType: 'user',
            targetId: user._id,
            meta,
          });
        }
        return { kind: 'signed_in', user };
      }

      if (input.inviteToken) await assertInviteMatches(input.inviteToken, profile.email, meta);
      const pendingToken = await signPendingGoogleSignup(
        { googleSub: profile.sub, email: profile.email, name: profile.name },
        env.JWT_ACCESS_SECRET,
      );
      return {
        kind: 'needs_profile',
        pendingToken,
        mode: input.inviteToken ? 'invite' : 'agency',
        profile: { name: profile.name, email: profile.email },
      };
    },

    /** The profile step: agencies need an Indian mobile, invited people may skip the phone. */
    async complete(
      input: GoogleCompleteInput,
      meta: RequestMeta,
    ): Promise<{ user: UserDoc; projectId?: string }> {
      const pending = await verifyPendingGoogleSignup(input.pendingToken, env.JWT_ACCESS_SECRET);
      const taken = await User.exists({
        $or: [{ email: pending.email }, { googleId: pending.googleSub }],
        deletedAt: null,
      });
      if (taken)
        throw conflict(
          'ACCOUNT_EXISTS',
          'You already have an account. Continue with Google to sign in.',
        );

      if (input.mode === 'agency') {
        const phoneE164 = normalizeIndianMobile(input.phone);
        if (!phoneE164) throw badRequest('INDIA_ONLY', 'Enter a valid Indian mobile number.');
        const { user } = await createAgencyAccount(
          {
            name: input.name,
            email: pending.email,
            agencyName: input.agencyName,
            phoneE164,
            passwordHash: null,
            googleId: pending.googleSub,
            emailVerified: true,
            timezone: input.timezone,
          },
          meta,
        );
        return { user };
      }

      const invite = await assertInviteMatches(input.inviteToken, pending.email, meta);
      const phone = input.phone ? normalizeInternationalPhone(input.phone) : null;
      const joined = await createInvitedAccount(
        invite,
        {
          name: input.name,
          passwordHash: null,
          googleId: pending.googleSub,
          phone,
          timezone: input.timezone,
        },
        meta,
      );
      realtime.toProject(joined.projectId, 'all', 'members.changed', {
        projectId: joined.projectId,
      });
      return joined;
    },
  };
}

export type GoogleAuthService = ReturnType<typeof createGoogleAuthService>;
