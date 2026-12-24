import {
  INDIA_ONLY_MESSAGE,
  normalizeIndianMobile,
  type ChangePasswordInput,
  type LoginInput,
  type RegisterInput,
  type ResetPasswordInput,
} from '@teevrakarya/shared';
import type { Types } from 'mongoose';
import { HOUR_MS, MINUTE_MS, generateToken, sha256 } from '../lib/crypto';
import { AppError, badRequest, gone } from '../lib/errors';
import { burnPasswordCheck, hashPassword, verifyPassword } from '../lib/password';
import { EmailToken, type EmailTokenPurpose } from '../models/email-token.model';
import { User, type UserDoc } from '../models/user.model';
import { createAgencyAccount, emailTakenError } from './accounts';
import { logSecurityEvent, recordAudit } from './audit';
import type { Notifier } from './notifier';
import type { McpTokenService } from './mcp-tokens';
import type { SessionService } from './sessions';
import type { RequestMeta } from './types';

/** After 5 wrong passwords the account locks for 1 minute, then 2, 4, 8 ... up to an hour. */
export const LOCK_AFTER_FAILURES = 5;
const MAX_LOCK_MINUTES = 60;

const VERIFY_LINK_TTL = 24 * HOUR_MS;
const RESET_LINK_TTL = HOUR_MS;

const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Email or password is incorrect.');

function describeWait(seconds: number): string {
  const minutes = Math.ceil(seconds / 60);
  return minutes <= 1 ? 'a minute' : `${minutes} minutes`;
}

export function createAuthService({
  notifier,
  sessions,
  mcpTokens,
}: {
  notifier: Notifier;
  sessions: SessionService;
  /** Password changes and resets also end every personal access token. */
  mcpTokens: Pick<McpTokenService, 'revokeAll'>;
}) {
  /** Creates a single-use emailed link. Older unused links of the same kind stop working. */
  async function issueEmailToken(
    userId: Types.ObjectId,
    purpose: EmailTokenPurpose,
    ttlMs: number,
  ) {
    await EmailToken.updateMany(
      { userId, purpose, usedAt: null },
      { $set: { usedAt: new Date() } },
    );
    const token = generateToken();
    await EmailToken.create({
      userId,
      purpose,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + ttlMs),
    });
    return token;
  }

  async function consumeEmailToken(token: string, purpose: EmailTokenPurpose) {
    const tokenHash = sha256(token);
    const now = new Date();
    const record = await EmailToken.findOneAndUpdate(
      { tokenHash, purpose, usedAt: null, expiresAt: { $gt: now } },
      { $set: { usedAt: now } },
      { returnDocument: 'after' },
    );
    if (record) return record;
    const existing = await EmailToken.findOne({ tokenHash, purpose });
    if (existing && !existing.usedAt && existing.expiresAt <= now) {
      throw gone('LINK_EXPIRED', 'This link has expired. Please request a new one.');
    }
    throw badRequest('LINK_INVALID', 'This link is not valid or has already been used.');
  }

  async function sendVerification(user: UserDoc) {
    const token = await issueEmailToken(user._id, 'verify_email', VERIFY_LINK_TTL);
    await notifier.verifyEmail(user, token);
  }

  return {
    async register(input: RegisterInput, meta: RequestMeta): Promise<UserDoc> {
      const phoneE164 = normalizeIndianMobile(input.phone);
      if (!phoneE164) {
        throw badRequest('INDIA_ONLY', INDIA_ONLY_MESSAGE, {
          fieldErrors: { phone: INDIA_ONLY_MESSAGE },
        });
      }
      if (await User.exists({ email: input.email })) throw emailTakenError();

      const { user } = await createAgencyAccount(
        {
          name: input.name,
          email: input.email,
          agencyName: input.agencyName,
          phoneE164,
          passwordHash: await hashPassword(input.password),
          googleId: null,
          emailVerified: false,
          timezone: input.timezone,
        },
        meta,
      );
      await sendVerification(user);
      return user;
    },

    async login(input: LoginInput, meta: RequestMeta): Promise<UserDoc> {
      const user = await User.findOne({ email: input.email, deletedAt: null });
      if (!user?.passwordHash) {
        await burnPasswordCheck(input.password);
        throw invalidCredentials();
      }

      if (user.lockedUntil && user.lockedUntil > new Date()) {
        const seconds = Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000);
        throw new AppError(
          429,
          'ACCOUNT_LOCKED',
          `Too many failed attempts. Try again in ${describeWait(seconds)}.`,
          {
            retryAfterSeconds: seconds,
          },
        );
      }

      if (!(await verifyPassword(user.passwordHash, input.password))) {
        const updated = await User.findOneAndUpdate(
          { _id: user._id },
          { $inc: { failedLoginCount: 1 } },
          { returnDocument: 'after' },
        );
        const failures = updated?.failedLoginCount ?? LOCK_AFTER_FAILURES;
        if (failures >= LOCK_AFTER_FAILURES) {
          const minutes = Math.min(2 ** (failures - LOCK_AFTER_FAILURES), MAX_LOCK_MINUTES);
          await User.updateOne(
            { _id: user._id },
            { $set: { lockedUntil: new Date(Date.now() + minutes * MINUTE_MS) } },
          );
          await logSecurityEvent('login.locked', {
            userId: user._id,
            meta,
            details: { failures, minutes },
          });
        }
        throw invalidCredentials();
      }

      await User.updateOne(
        { _id: user._id },
        { $set: { failedLoginCount: 0, lockedUntil: null, lastLoginAt: new Date() } },
      );
      return user;
    },

    async verifyEmail(token: string, meta: RequestMeta): Promise<void> {
      const record = await consumeEmailToken(token, 'verify_email');
      const user = await User.findOne({ _id: record.userId, deletedAt: null });
      if (!user)
        throw badRequest('LINK_INVALID', 'This link is not valid or has already been used.');
      if (user.emailVerifiedAt) return;
      user.emailVerifiedAt = new Date();
      await user.save();
      await recordAudit({
        actorId: user._id,
        action: 'user.email_verified',
        targetType: 'user',
        targetId: user._id,
        meta,
      });
    },

    async resendVerification(user: UserDoc): Promise<void> {
      if (user.emailVerifiedAt) return;
      await sendVerification(user);
    },

    /** Always succeeds, so the response never tells anyone which emails have accounts. */
    async forgotPassword(email: string): Promise<void> {
      const user = await User.findOne({ email, deletedAt: null });
      if (!user) return;
      const token = await issueEmailToken(user._id, 'reset_password', RESET_LINK_TTL);
      await notifier.resetPassword(user, token);
    },

    async resetPassword(input: ResetPasswordInput, meta: RequestMeta): Promise<void> {
      const record = await consumeEmailToken(input.token, 'reset_password');
      const user = await User.findOne({ _id: record.userId, deletedAt: null });
      if (!user)
        throw badRequest('LINK_INVALID', 'This link is not valid or has already been used.');
      user.passwordHash = await hashPassword(input.password);
      user.failedLoginCount = 0;
      user.lockedUntil = null;
      // The link reached their inbox, so the address is verified too.
      user.emailVerifiedAt ??= new Date();
      await user.save();
      await sessions.revokeAll(user.id, 'password_reset');
      await mcpTokens.revokeAll(user.id, 'password_reset');
      await recordAudit({
        actorId: user._id,
        action: 'user.password_reset',
        targetType: 'user',
        targetId: user._id,
        meta,
      });
      await logSecurityEvent('password.reset', { userId: user._id, meta });
      await notifier.passwordChanged(user);
    },

    /** Signs out every other device; the current one stays signed in. */
    async changePassword(
      user: UserDoc,
      input: ChangePasswordInput,
      meta: RequestMeta,
      currentSessionId: string,
    ): Promise<void> {
      if (!user.passwordHash) {
        throw badRequest(
          'VALIDATION_ERROR',
          'Your account uses Google sign-in. Use "Forgot password" to set a password.',
        );
      }
      if (!(await verifyPassword(user.passwordHash, input.currentPassword))) {
        throw badRequest('VALIDATION_ERROR', 'Your current password is incorrect.', {
          fieldErrors: { currentPassword: 'Your current password is incorrect.' },
        });
      }
      user.passwordHash = await hashPassword(input.newPassword);
      await user.save();
      await sessions.revokeAll(user.id, 'password_changed', { exceptSessionId: currentSessionId });
      await mcpTokens.revokeAll(user.id, 'password_changed');
      await recordAudit({
        actorId: user._id,
        action: 'user.password_changed',
        targetType: 'user',
        targetId: user._id,
        meta,
      });
      await logSecurityEvent('password.changed', { userId: user._id, meta });
      await notifier.passwordChanged(user);
    },
  };
}

export type AuthService = ReturnType<typeof createAuthService>;
