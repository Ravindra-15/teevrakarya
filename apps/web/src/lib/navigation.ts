/**
 * Only same-site paths are allowed as a post-login destination, so a crafted
 * "?next=https://evil.example" link cannot send people to another site.
 */
export function safeNextPath(next: string | null | undefined, fallback = '/app'): string {
  if (!next || !next.startsWith('/') || next.startsWith('//') || next.startsWith('/\\'))
    return fallback;
  return next;
}

/** Removes a secret token from the address bar once it has been read. */
export function stripTokenFromUrl(): void {
  const url = new URL(window.location.href);
  if (!url.searchParams.has('token')) return;
  url.searchParams.delete('token');
  window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
}

export function browserTimeZone(): string {
  try {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return zone === 'Asia/Calcutta' ? 'Asia/Kolkata' : zone || 'Asia/Kolkata';
  } catch {
    return 'Asia/Kolkata';
  }
}
