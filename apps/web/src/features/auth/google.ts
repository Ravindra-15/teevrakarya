import type { GoogleSignInResponse } from '@teevrakarya/shared';

export const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID ?? '';
export const googleEnabled = GOOGLE_CLIENT_ID.length > 0;

const STORAGE_KEY = 'tk-google-pending';
const MAX_AGE_MS = 14 * 60 * 1000; // the server's pending token lives 15 minutes

export type PendingGoogle = Extract<GoogleSignInResponse, { status: 'needs_profile' }> & {
  inviteToken?: string;
  savedAt: number;
};

/** Kept in sessionStorage (this tab only) between Google login and the profile step. */
export function savePendingGoogle(data: Omit<PendingGoogle, 'savedAt'>): void {
  sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ ...data, savedAt: Date.now() }));
}

export function readPendingGoogle(): PendingGoogle | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw) as PendingGoogle;
    if (Date.now() - data.savedAt > MAX_AGE_MS) {
      sessionStorage.removeItem(STORAGE_KEY);
      return null;
    }
    return data;
  } catch {
    return null;
  }
}

export function clearPendingGoogle(): void {
  sessionStorage.removeItem(STORAGE_KEY);
}

let scriptPromise: Promise<void> | null = null;

/** Loads Google Identity Services only on pages that show the button. */
export function loadGoogleScript(): Promise<void> {
  scriptPromise ??= new Promise<void>((resolve, reject) => {
    if (window.google) {
      resolve();
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      scriptPromise = null;
      reject(new Error('Google sign-in could not load'));
    };
    document.head.append(script);
  });
  return scriptPromise;
}
