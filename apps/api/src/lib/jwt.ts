import { SignJWT, errors, jwtVerify } from 'jose';
import { AppError, unauthorized } from './errors';

const ISSUER = 'teevrakarya-api';
const ACCESS_AUDIENCE = 'teevrakarya-web';
const GOOGLE_SIGNUP_AUDIENCE = 'teevrakarya-google-signup';

const keys = new Map<string, Uint8Array>();
function keyFor(secret: string): Uint8Array {
  let key = keys.get(secret);
  if (!key) {
    key = new TextEncoder().encode(secret);
    keys.set(secret, key);
  }
  return key;
}

export interface AccessClaims {
  userId: string;
  sessionId: string;
}

/**
 * Short-lived access token. It carries only who you are and which session you are in.
 * Project roles are never put in the token: they are checked against the database on every
 * request, so removing someone from a project takes effect immediately.
 */
export function signAccessToken(
  claims: AccessClaims,
  secret: string,
  ttlMinutes: number,
): Promise<string> {
  return new SignJWT({ sid: claims.sessionId })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(claims.userId)
    .setIssuer(ISSUER)
    .setAudience(ACCESS_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${ttlMinutes}m`)
    .sign(keyFor(secret));
}

export async function verifyAccessToken(token: string, secret: string): Promise<AccessClaims> {
  let payload: Awaited<ReturnType<typeof jwtVerify>>['payload'];
  try {
    ({ payload } = await jwtVerify(token, keyFor(secret), {
      issuer: ISSUER,
      audience: ACCESS_AUDIENCE,
      algorithms: ['HS256'],
    }));
  } catch (error) {
    if (error instanceof errors.JWTExpired) {
      throw unauthorized('TOKEN_EXPIRED', 'Your session needs a refresh.');
    }
    throw unauthorized();
  }
  if (typeof payload.sub !== 'string' || typeof payload.sid !== 'string') throw unauthorized();
  return { userId: payload.sub, sessionId: payload.sid };
}

export interface PendingGoogleSignup {
  googleSub: string;
  email: string;
  name: string;
}

/**
 * After Google login, a new user still has to give consent and (for agencies) a phone number.
 * Nothing is stored until then: the verified Google profile travels in this 15-minute signed token.
 */
export function signPendingGoogleSignup(
  claims: PendingGoogleSignup,
  secret: string,
): Promise<string> {
  return new SignJWT({ email: claims.email, name: claims.name })
    .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
    .setSubject(claims.googleSub)
    .setIssuer(ISSUER)
    .setAudience(GOOGLE_SIGNUP_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(keyFor(secret));
}

export async function verifyPendingGoogleSignup(
  token: string,
  secret: string,
): Promise<PendingGoogleSignup> {
  try {
    const { payload } = await jwtVerify(token, keyFor(secret), {
      issuer: ISSUER,
      audience: GOOGLE_SIGNUP_AUDIENCE,
      algorithms: ['HS256'],
    });
    if (
      typeof payload.sub !== 'string' ||
      typeof payload.email !== 'string' ||
      typeof payload.name !== 'string'
    ) {
      throw new Error('Incomplete claims');
    }
    return { googleSub: payload.sub, email: payload.email, name: payload.name };
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw unauthorized(
      'SESSION_EXPIRED',
      'Your Google sign-in expired. Please continue with Google again.',
    );
  }
}
