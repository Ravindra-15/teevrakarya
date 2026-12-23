import { CircleAlert, Loader2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { usePageTitle } from '@/hooks/use-page-title';
import { errorMessage } from '@/lib/errors';
import { useCompleteInstall } from './queries';

/**
 * GitHub sends people here after they install the Teevrakarya app. The server checks the
 * one-time state and asks GitHub whether this person can manage the installation.
 */
export function GithubCallbackPage() {
  usePageTitle('Connecting GitHub');
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const complete = useCompleteInstall();
  const started = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const code = params.get('code');
  const installationId = Number(params.get('installation_id'));
  const state = params.get('state');
  const setupAction = params.get('setup_action');
  const missing = !code || !state || !Number.isInteger(installationId) || installationId <= 0;

  useEffect(() => {
    // Strict mode runs effects twice in development; the state can only be used once.
    if (started.current || missing) return;
    started.current = true;
    complete.mutate(
      { code, installationId, state },
      {
        onSuccess: ({ projectId }) => {
          toast.success('GitHub connected. Now add the repositories this project uses.');
          void navigate(`/app/projects/${projectId}/code`, { replace: true });
        },
        onError: (failure) => setError(errorMessage(failure)),
      },
    );
  }, [code, complete, installationId, missing, navigate, state]);

  const message = missing
    ? setupAction === 'request'
      ? 'Your GitHub organisation needs an owner to approve the Teevrakarya app. Once they approve it, connect again from the Code tab.'
      : 'This page needs the details GitHub sends back. Start again from the project’s Code tab.'
    : error;

  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-4 py-16 text-center">
      {message ? (
        <>
          <span className="flex size-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <CircleAlert className="size-6" aria-hidden="true" />
          </span>
          <h1 className="text-xl font-semibold">GitHub was not connected</h1>
          <p className="text-sm text-muted-foreground" role="alert">
            {message}
          </p>
          <Button asChild variant="outline">
            <Link to="/app/projects">Back to projects</Link>
          </Button>
        </>
      ) : (
        <>
          <Loader2
            className="size-8 animate-spin text-primary motion-reduce:animate-none"
            aria-hidden="true"
          />
          <h1 className="text-xl font-semibold" role="status">
            Connecting GitHub…
          </h1>
          <p className="text-sm text-muted-foreground">Checking your access with GitHub.</p>
        </>
      )}
    </div>
  );
}
