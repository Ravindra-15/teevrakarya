import type { AuthResponse, UserDto } from '@teevrakarya/shared';
import { createContext } from 'react';

export type AuthStatus = 'loading' | 'authenticated' | 'anonymous';

export interface AuthContextValue {
  status: AuthStatus;
  user: UserDto | null;
  /** Call after sign-in, sign-up or accepting an invite. */
  setSession: (session: AuthResponse) => void;
  setUser: (user: UserDto) => void;
  signOut: () => Promise<void>;
}

export const AuthContext = createContext<AuthContextValue | null>(null);
