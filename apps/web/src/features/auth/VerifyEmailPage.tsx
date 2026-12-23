import type { UserDto } from '@teevrakarya/shared';
import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, Loader2, MailWarning } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { usePageTitle } from '@/hooks/use-page-title';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/errors';
import { stripTokenFromUrl } from '@/lib/navigation';
import { AuthLayout } from './AuthLayout';
import { useAuth } from './use-auth';

export function VerifyEmailPage() {
  usePageTitle('Verify your email');
  const { status, setUser } = useAuth();
  const [token] = useState(() => new URLSearchParams(window.location.search).get('token') ?? '');
  const started = useRef(false);

  const verify = useMutation({
    mutationFn: () => api('/auth/verify-email', { method: 'POST', body: { token }, auth: false }),
  });
  const resend = useMutation({
    mutationFn: () => api('/auth/resend-verification', { method: 'POST' }),
    onSuccess: () => toast.success('We sent you a new verification link.'),
    onError: (error) => toast.error(errorMessage(error)),
  });

  const verifyNow = verify.mutate;
  useEffect(() => {
    stripTokenFromUrl();
    if (started.current || !token) return;
    started.current = true;
    verifyNow();
  }, [token, verifyNow]);

  // Once verified, refresh the signed-in user so banners disappear.
  const verified = verify.isSuccess;
  useEffect(() => {
    if (!verified || status !== 'authenticated') return;
    void api<{ user: UserDto }>('/me').then(({ user }) => setUser(user));
  }, [verified, status, setUser]);

  const continueTo = status === 'authenticated' ? '/app/projects' : '/sign-in';

  return (
    <AuthLayout title="Verify your email">
      <Card>
        <CardContent className="flex flex-col items-center gap-4 py-10 text-center">
          {!token || verify.isError ? (
            <>
              <MailWarning className="size-10 text-destructive" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold">We could not verify your email</p>
                <p className="text-sm text-muted-foreground">
                  {token ? errorMessage(verify.error) : 'This link is incomplete.'}
                </p>
              </div>
              {status === 'authenticated' ? (
                <Button onClick={() => resend.mutate()} disabled={resend.isPending}>
                  {resend.isPending ? <Loader2 className="animate-spin" /> : null}
                  Send a new link
                </Button>
              ) : (
                <Button asChild variant="outline">
                  <Link to="/sign-in?next=/app/account">Sign in to get a new link</Link>
                </Button>
              )}
            </>
          ) : verify.isSuccess ? (
            <>
              <CheckCircle2 className="size-10 text-success" aria-hidden="true" />
              <div className="space-y-1">
                <p className="font-semibold">Your email is verified</p>
                <p className="text-sm text-muted-foreground">
                  You can now create projects and invite people.
                </p>
              </div>
              <Button asChild>
                <Link to={continueTo}>Continue</Link>
              </Button>
            </>
          ) : (
            <div role="status" className="flex flex-col items-center gap-3">
              <Loader2 className="size-8 animate-spin text-primary" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">Checking your link…</p>
            </div>
          )}
        </CardContent>
      </Card>
    </AuthLayout>
  );
}
