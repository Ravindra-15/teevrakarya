import { useMutation } from '@tanstack/react-query';
import { MailCheck } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useCurrentUser } from '@/features/auth/use-auth';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/errors';

/** Until the email is verified, creating projects and inviting people stay locked (server-side too). */
export function VerifyEmailBanner() {
  const user = useCurrentUser();
  const resend = useMutation({
    mutationFn: () => api('/auth/resend-verification', { method: 'POST' }),
    onSuccess: () => toast.success(`We sent a new link to ${user.email}.`),
    onError: (error) => toast.error(errorMessage(error)),
  });

  if (user.emailVerified) return null;
  return (
    <div className="border-b bg-warning-soft">
      <div className="mx-auto flex max-w-6xl flex-col gap-2 px-4 py-3 text-sm sm:flex-row sm:items-center sm:justify-between sm:px-6 lg:px-10">
        <p className="flex items-start gap-2">
          <MailCheck className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>
            Please verify your email. We sent a link to{' '}
            <strong className="font-semibold">{user.email}</strong>. You need it to create projects
            and invite people.
          </span>
        </p>
        <Button
          size="sm"
          variant="outline"
          onClick={() => resend.mutate()}
          disabled={resend.isPending}
          className="shrink-0 bg-background"
        >
          Resend link
        </Button>
      </div>
    </div>
  );
}
