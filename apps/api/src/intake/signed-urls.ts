import { createHmac, timingSafeEqual } from 'node:crypto';

/**
 * Short-lived links to screenshots. An <img> tag cannot send our access token, so the API signs
 * each link (HMAC-SHA256) for the people allowed to see the file at the moment they load it.
 * Links last 1–1.5 hours and are rounded to 30-minute steps, so a page that re-fetches gets the
 * same link (the browser can cache the image), and a deleted file stops loading at once.
 *
 * The scope records whether the link was issued to someone who may see held-back files
 * (project managers). A link issued to anyone else stops working if the file is later held back.
 */
const LIFETIME_SECONDS = 60 * 60;
const STEP_SECONDS = 30 * 60;

export type FileLinkScope = 'all' | 'held';
const SCOPE_CODES: Record<FileLinkScope, string> = { all: 'p', held: 'h' };

function signingKey(secret: string): Buffer {
  // A separate key for this purpose, derived from the server secret.
  return createHmac('sha256', secret).update('teevrakarya:file-links:v1').digest();
}

function signature(uploadId: string, expires: number, scope: string, secret: string): Buffer {
  return createHmac('sha256', signingKey(secret))
    .update(`${uploadId}.${expires}.${scope}`)
    .digest();
}

export function signFileUrl(
  uploadId: string,
  secret: string,
  scope: FileLinkScope,
  now = Date.now(),
): string {
  const expires =
    Math.ceil((Math.floor(now / 1000) + LIFETIME_SECONDS) / STEP_SECONDS) * STEP_SECONDS;
  const code = SCOPE_CODES[scope];
  const sig = signature(uploadId, expires, code, secret).toString('base64url');
  return `/api/v1/files/${uploadId}?exp=${expires}&s=${code}&sig=${sig}`;
}

/** The link's scope when it is genuine and unexpired, otherwise null. */
export function verifyFileSignature(
  input: { uploadId: string; exp: unknown; s: unknown; sig: unknown },
  secret: string,
  now = Date.now(),
): FileLinkScope | null {
  const { exp, s, sig } = input;
  if (typeof exp !== 'string' || typeof s !== 'string' || typeof sig !== 'string') return null;
  if (!/^\d{1,12}$/.test(exp) || !/^[\w-]{43}$/.test(sig)) return null;
  const scope = (Object.keys(SCOPE_CODES) as FileLinkScope[]).find((key) => SCOPE_CODES[key] === s);
  if (!scope) return null;
  const expires = Number(exp);
  if (expires * 1000 < now) return null;
  const expected = signature(input.uploadId, expires, s, secret);
  const given = Buffer.from(sig, 'base64url');
  return given.length === expected.length && timingSafeEqual(given, expected) ? scope : null;
}
