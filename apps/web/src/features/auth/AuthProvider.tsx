import type { AuthResponse, UserDto } from '@teevrakarya/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { logoutRequest, onSessionChange, refreshSession, setAccessToken } from '@/lib/api';
import { AuthContext, type AuthStatus } from './auth-context';

const SIGNED_OUT = 'signed-out';

export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<{ status: AuthStatus; user: UserDto | null }>({
    status: 'loading',
    user: null,
  });
  const channel = useRef<BroadcastChannel | null>(null);

  const endSession = useCallback(() => {
    setAccessToken(null);
    queryClient.clear();
    setState({ status: 'anonymous', user: null });
  }, [queryClient]);

  useEffect(() => {
    let active = true;
    const unsubscribe = onSessionChange((session) => {
      if (!active) return;
      if (session) setState({ status: 'authenticated', user: session.user });
      else endSession();
    });

    // On load, the httpOnly refresh cookie (if any) restores the session.
    void refreshSession().then((session) => {
      if (active && !session)
        setState((current) =>
          current.status === 'loading' ? { status: 'anonymous', user: null } : current,
        );
    });

    // Signing out in one tab signs out every tab.
    if ('BroadcastChannel' in window) {
      channel.current = new BroadcastChannel('teevrakarya-auth');
      channel.current.onmessage = (event: MessageEvent) => {
        if (active && event.data === SIGNED_OUT) endSession();
      };
    }

    return () => {
      active = false;
      unsubscribe();
      channel.current?.close();
      channel.current = null;
    };
  }, [endSession]);

  const setSession = useCallback((session: AuthResponse) => {
    setAccessToken(session.accessToken);
    setState({ status: 'authenticated', user: session.user });
  }, []);

  const setUser = useCallback((user: UserDto) => {
    setState((current) => ({ ...current, user }));
  }, []);

  const signOut = useCallback(async () => {
    try {
      await logoutRequest();
    } finally {
      channel.current?.postMessage(SIGNED_OUT);
      endSession();
    }
  }, [endSession]);

  const value = useMemo(
    () => ({ ...state, setSession, setUser, signOut }),
    [state, setSession, setUser, signOut],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
