import {
  forgotPasswordSchema,
  googleCompleteSchema,
  googleSignInSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  verifyEmailSchema,
  type AuthResponse,
  type GoogleSignInResponse,
} from '@teevrakarya/shared';
import type { Request, Response } from 'express';
import type { Env } from '../config/env';
import { sessionEnded } from '../lib/errors';
import {
  clearRefreshCookie,
  getAuth,
  readRefreshCookie,
  requestMeta,
  setRefreshCookie,
} from '../lib/http';
import type { UserDoc } from '../models/user.model';
import { toUserDto } from '../serializers';
import type { Services } from '../services';

export function createAuthController({ services, env }: { services: Services; env: Env }) {
  /** Starts a session: access token in the body, refresh token in an httpOnly cookie. */
  async function startSession(
    req: Request,
    res: Response,
    user: UserDoc,
    status = 200,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    const issued = await services.sessions.create(user.id, requestMeta(req));
    setRefreshCookie(res, issued.refreshToken, issued.refreshExpiresAt, env);
    const body: AuthResponse = { accessToken: issued.accessToken, user: toUserDto(user) };
    res.status(status).json({ ...body, ...extra });
  }

  return {
    startSession,

    register: async (req: Request, res: Response) => {
      const input = registerSchema.parse(req.body);
      const user = await services.auth.register(input, requestMeta(req));
      await startSession(req, res, user, 201);
    },

    login: async (req: Request, res: Response) => {
      const input = loginSchema.parse(req.body);
      const user = await services.auth.login(input, requestMeta(req));
      await startSession(req, res, user);
    },

    refresh: async (req: Request, res: Response) => {
      const raw = readRefreshCookie(req);
      if (!raw) throw sessionEnded();
      try {
        const rotated = await services.sessions.rotate(raw, requestMeta(req));
        setRefreshCookie(res, rotated.refreshToken, rotated.refreshExpiresAt, env);
        res.json({
          accessToken: rotated.accessToken,
          user: toUserDto(rotated.user),
        } satisfies AuthResponse);
      } catch (error) {
        clearRefreshCookie(res, env);
        throw error;
      }
    },

    logout: async (req: Request, res: Response) => {
      const raw = readRefreshCookie(req);
      if (raw) await services.sessions.revokeByRefreshToken(raw);
      clearRefreshCookie(res, env);
      res.status(204).end();
    },

    verifyEmail: async (req: Request, res: Response) => {
      const { token } = verifyEmailSchema.parse(req.body);
      await services.auth.verifyEmail(token, requestMeta(req));
      res.json({ verified: true });
    },

    resendVerification: async (req: Request, res: Response) => {
      await services.auth.resendVerification(getAuth(req).user);
      res.json({ sent: true });
    },

    forgotPassword: async (req: Request, res: Response) => {
      const { email } = forgotPasswordSchema.parse(req.body);
      await services.auth.forgotPassword(email);
      res.json({
        message: 'If an account exists for this email, we have sent a link to reset the password.',
      });
    },

    resetPassword: async (req: Request, res: Response) => {
      const input = resetPasswordSchema.parse(req.body);
      await services.auth.resetPassword(input, requestMeta(req));
      res.json({ reset: true });
    },

    google: async (req: Request, res: Response) => {
      const input = googleSignInSchema.parse(req.body);
      const result = await services.google.signIn(input, requestMeta(req));
      if (result.kind === 'signed_in') {
        const issued = await services.sessions.create(result.user.id, requestMeta(req));
        setRefreshCookie(res, issued.refreshToken, issued.refreshExpiresAt, env);
        res.json({
          status: 'signed_in',
          accessToken: issued.accessToken,
          user: toUserDto(result.user),
        } satisfies GoogleSignInResponse);
        return;
      }
      res.json({
        status: 'needs_profile',
        pendingToken: result.pendingToken,
        mode: result.mode,
        profile: result.profile,
      } satisfies GoogleSignInResponse);
    },

    googleComplete: async (req: Request, res: Response) => {
      const input = googleCompleteSchema.parse(req.body);
      const { user, projectId } = await services.google.complete(input, requestMeta(req));
      await startSession(req, res, user, 201, projectId ? { projectId } : {});
    },
  };
}

export type AuthController = ReturnType<typeof createAuthController>;
