import { useEffect, useRef, useState } from 'react';
import { useTheme } from '@/components/theme/use-theme';
import { GOOGLE_CLIENT_ID, googleEnabled, loadGoogleScript } from './google';

interface GoogleButtonProps {
  onCredential: (credential: string) => void;
  text?: 'continue_with' | 'signin_with' | 'signup_with';
}

/** Google's own button (required by their branding rules), sized to its container. */
export function GoogleButton({ onCredential, text = 'continue_with' }: GoogleButtonProps) {
  const container = useRef<HTMLDivElement>(null);
  const callback = useRef(onCredential);
  const { resolvedTheme } = useTheme();
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    callback.current = onCredential;
  });

  useEffect(() => {
    if (!googleEnabled) return;
    let cancelled = false;
    loadGoogleScript()
      .then(() => {
        const element = container.current;
        if (cancelled || !element || !window.google) return;
        window.google.accounts.id.initialize({
          client_id: GOOGLE_CLIENT_ID,
          callback: (response) => callback.current(response.credential),
          ux_mode: 'popup',
        });
        element.replaceChildren();
        window.google.accounts.id.renderButton(element, {
          type: 'standard',
          theme: resolvedTheme === 'dark' ? 'filled_black' : 'outline',
          size: 'large',
          text,
          shape: 'rectangular',
          logo_alignment: 'center',
          width: Math.min(Math.max(element.offsetWidth, 220), 400),
        });
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [resolvedTheme, text]);

  if (!googleEnabled) return null;
  if (failed) {
    return (
      <p className="text-center text-sm text-muted-foreground">
        Google sign-in could not load. Please use email.
      </p>
    );
  }
  return <div ref={container} className="flex min-h-10 w-full justify-center" />;
}
