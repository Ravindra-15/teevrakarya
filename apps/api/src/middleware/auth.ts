import type { NextFunction, Request, Response } from 'express';
import type { Env } from '../config/env';
import { AppError, unauthorized } from '../lib/errors';
import { getAuth } from '../lib/http';
import { verifyAccessToken } from '../lib/jwt';
import type { SessionService } from '../services/sessions';

export function createAuthMiddleware({ env, sessions }: { env: Env; sessions: SessionService }) {
  /** Checks the Bearer access token, then that its session is still live and the user still exists. */
  async function requireAuth(req: Request, _res: Response, next: NextFunction): Promise<void> {
    const header = req.get('authorization');
    if (!header?.startsWith('Bearer ')) throw unauthorized();
    const claims = await verifyAccessToken(
      header.slice('Bearer '.length).trim(),
      env.JWT_ACCESS_SECRET,
    );
    const user = await sessions.validate(claims.sessionId, claims.userId);
    req.auth = { userId: user.id, sessionId: claims.sessionId, user };
    next();
  }

  /** Creating projects and inviting people needs a verified email. */
  function requireVerifiedEmail(req: Request, _res: Response, next: NextFunction): void {
    const { user } = getAuth(req);
    if (!user.emailVerifiedAt) {
      throw new AppError(
        403,
        'EMAIL_NOT_VERIFIED',
        `Verify your email first. We sent a link to ${user.email}.`,
      );
    }
    next();
  }

  return { requireAuth, requireVerifiedEmail };
}
