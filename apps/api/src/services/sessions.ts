import { isObjectIdOrHexString, type ClientSession } from 'mongoose';
import type { Env } from '../config/env';
import type { Realtime } from '../realtime/types';
import { DAY_MS, generateToken, sha256 } from '../lib/crypto';
import { sessionEnded } from '../lib/errors';
import { signAccessToken } from '../lib/jwt';
import { RefreshToken, Session, type SessionDoc } from '../models/session.model';
import { User, type UserDoc } from '../models/user.model';
import { logSecurityEvent } from './audit';
import type { RequestMeta } from './types';

export interface IssuedSession {
  sessionId: string;
  accessToken: string;
  refreshToken: string;
  refreshExpiresAt: Date;
}

/**
 * Sessions with rotating refresh tokens:
 * - every refresh swaps the token for a new one;
 * - presenting an already-used token means it was copied, so the whole session is revoked;
 * - logout and password changes revoke sessions on the server.
 */
export function createSessionService({ env, realtime }: { env: Env; realtime?: Realtime }) {
  function accessTokenFor(userId: string, sessionId: string) {
    return signAccessToken(
      { userId, sessionId },
      env.JWT_ACCESS_SECRET,
      env.ACCESS_TOKEN_TTL_MINUTES,
    );
  }

  async function issueRefreshToken(session: SessionDoc): Promise<{ raw: string; expiresAt: Date }> {
    const raw = generateToken();
    const expiresAt = new Date(
      Math.min(Date.now() + env.REFRESH_TOKEN_TTL_DAYS * DAY_MS, session.expiresAt.getTime()),
    );
    await RefreshToken.create({
      sessionId: session._id,
      userId: session.userId,
      tokenHash: sha256(raw),
      expiresAt,
    });
    return { raw, expiresAt };
  }

  async function revoke(sessionId: string, reason: string): Promise<void> {
    realtime?.disconnectSession(sessionId);
    await Session.updateOne(
      { _id: sessionId, revokedAt: null },
      { $set: { revokedAt: new Date(), revokedReason: reason } },
    );
  }

  return {
    async create(userId: string, meta: RequestMeta): Promise<IssuedSession> {
      const now = new Date();
      const session = await Session.create({
        userId,
        expiresAt: new Date(now.getTime() + env.SESSION_MAX_AGE_DAYS * DAY_MS),
        lastUsedAt: now,
        userAgent: meta.userAgent,
        ip: meta.ip,
      });
      const refresh = await issueRefreshToken(session);
      return {
        sessionId: session.id,
        accessToken: await accessTokenFor(userId, session.id),
        refreshToken: refresh.raw,
        refreshExpiresAt: refresh.expiresAt,
      };
    },

    async rotate(rawToken: string, meta: RequestMeta): Promise<IssuedSession & { user: UserDoc }> {
      const tokenHash = sha256(rawToken);
      const now = new Date();
      // Claim the token atomically, so two parallel refreshes cannot both use it.
      const claimed = await RefreshToken.findOneAndUpdate(
        { tokenHash, usedAt: null, expiresAt: { $gt: now } },
        { $set: { usedAt: now } },
        { returnDocument: 'after' },
      );

      if (!claimed) {
        const existing = await RefreshToken.findOne({ tokenHash });
        if (existing?.usedAt) {
          await revoke(existing.sessionId.toString(), 'refresh_token_reuse');
          await logSecurityEvent('refresh.reuse_detected', {
            userId: existing.userId,
            meta,
            details: { sessionId: existing.sessionId.toString() },
          });
        }
        throw sessionEnded();
      }

      const session = await Session.findById(claimed.sessionId);
      if (!session || session.revokedAt || session.expiresAt <= now) throw sessionEnded();

      const user = await User.findById(claimed.userId);
      if (!user || user.deletedAt) {
        await revoke(session.id, 'user_unavailable');
        throw sessionEnded();
      }

      session.lastUsedAt = now;
      if (meta.ip) session.ip = meta.ip;
      await session.save();

      const refresh = await issueRefreshToken(session);
      return {
        user,
        sessionId: session.id,
        accessToken: await accessTokenFor(user.id, session.id),
        refreshToken: refresh.raw,
        refreshExpiresAt: refresh.expiresAt,
      };
    },

    /** Checked on every authenticated request, so a revoked session stops working at once. */
    async validate(sessionId: string, userId: string): Promise<UserDoc> {
      if (!isObjectIdOrHexString(sessionId) || !isObjectIdOrHexString(userId)) throw sessionEnded();
      const [session, user] = await Promise.all([
        Session.findById(sessionId).select('userId revokedAt expiresAt'),
        User.findById(userId),
      ]);
      if (!session || session.revokedAt || session.expiresAt <= new Date()) throw sessionEnded();
      if (session.userId.toString() !== userId) throw sessionEnded();
      if (!user || user.deletedAt) throw sessionEnded();
      return user;
    },

    revoke,

    async revokeByRefreshToken(rawToken: string): Promise<void> {
      const token = await RefreshToken.findOne({ tokenHash: sha256(rawToken) });
      if (token) await revoke(token.sessionId.toString(), 'logout');
    },

    async revokeAll(
      userId: string,
      reason: string,
      options: { exceptSessionId?: string; session?: ClientSession } = {},
    ): Promise<void> {
      const filter = {
        userId,
        revokedAt: null,
        ...(options.exceptSessionId ? { _id: { $ne: options.exceptSessionId } } : {}),
      };
      const ended = await Session.find(filter)
        .select('_id')
        .session(options.session ?? null);
      await Session.updateMany(
        filter,
        { $set: { revokedAt: new Date(), revokedReason: reason } },
        { session: options.session },
      );
      // Live connections of those sessions end too (the current device stays connected).
      for (const session of ended) realtime?.disconnectSession(session.id);
    },
  };
}

export type SessionService = ReturnType<typeof createSessionService>;
