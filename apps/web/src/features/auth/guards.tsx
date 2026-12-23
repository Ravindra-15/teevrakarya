import { Navigate, Outlet, useLocation, useSearchParams } from 'react-router';
import { FullPageLoader } from '@/components/common/FullPageLoader';
import { safeNextPath } from '@/lib/navigation';
import { useAuth } from './use-auth';

/** Pages for signed-in users. Others go to sign-in and come back afterwards. */
export function RequireAuth() {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <FullPageLoader />;
  if (status === 'anonymous') {
    const next = encodeURIComponent(`${location.pathname}${location.search}`);
    return <Navigate to={`/sign-in?next=${next}`} replace />;
  }
  return <Outlet />;
}

/** Sign-in and sign-up pages. Signed-in users go straight to the app. */
export function GuestOnly() {
  const { status } = useAuth();
  const [params] = useSearchParams();
  if (status === 'loading') return <FullPageLoader />;
  if (status === 'authenticated') return <Navigate to={safeNextPath(params.get('next'))} replace />;
  return <Outlet />;
}
