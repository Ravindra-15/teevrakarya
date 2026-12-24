import type { CookieOptions, Request, Response } from 'express';
import type { Env } from '../config/env';
import type { RequestMeta } from '../services/types';
import { unauthorized } from './errors';
import type { AuthContext } from '../types/auth';

export const REFRESH_COOKIE = 'tk_refresh';
/** The refresh cookie is only ever sent to the auth routes. */
const REFRESH_COOKIE_PATH = '/api/v1/auth';

function refreshCookieOptions(env: Env): CookieOptions {
  return {
    httpOnly: true,
    secure: env.COOKIE_SECURE,
    sameSite: 'strict',
    path: REFRESH_COOKIE_PATH,
  };
}

export function setRefreshCookie(res: Response, token: string, expiresAt: Date, env: Env): void {
  res.cookie(REFRESH_COOKIE, token, { ...refreshCookieOptions(env), expires: expiresAt });
}

export function clearRefreshCookie(res: Response, env: Env): void {
  res.clearCookie(REFRESH_COOKIE, refreshCookieOptions(env));
}

export function readRefreshCookie(req: Request): string | null {
  const cookies = req.cookies as Record<string, unknown> | undefined;
  const value = cookies?.[REFRESH_COOKIE];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

export function requestMeta(req: Request): RequestMeta {
  return {
    ip: req.ip ?? null,
    userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
    // Changes made through a personal access token show as "via MCP" in the audit log.
    via: req.auth?.mcp ? 'mcp' : 'web',
  };
}

/** The signed-in user. Only call this on routes behind requireAuth. */
export function getAuth(req: Request): AuthContext {
  if (!req.auth) throw unauthorized();
  return req.auth;
}

/** Route params are strings in practice; this keeps TypeScript and odd input honest. */
export function param(req: Request, name: string): string {
  const value: unknown = req.params[name];
  return typeof value === 'string' ? value : '';
}
