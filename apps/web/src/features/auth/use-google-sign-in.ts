import type { GoogleSignInResponse } from '@teevrakarya/shared';
import { useCallback } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { safeNextPath } from '@/lib/navigation';
import { savePendingGoogle } from './google';
import { useAuth } from './use-auth';

/** Existing users are signed in; new users go to the profile step (consent, phone). */
export function useGoogleSignIn(options: { inviteToken?: string; next?: string | null } = {}) {
  const { setSession } = useAuth();
  const navigate = useNavigate();
  const { inviteToken, next } = options;

  return useCallback(
    async (credential: string) => {
      try {
        const result = await api<GoogleSignInResponse>('/auth/google', {
          method: 'POST',
          auth: false,
          body: { credential, ...(inviteToken ? { inviteToken } : {}) },
        });
        if (result.status === 'signed_in') {
          setSession(result);
          void navigate(safeNextPath(next), { replace: true });
          return;
        }
        savePendingGoogle({ ...result, ...(inviteToken ? { inviteToken } : {}) });
        void navigate('/complete-profile');
      } catch (error) {
        toast.error(errorMessage(error));
      }
    },
    [inviteToken, next, navigate, setSession],
  );
}
