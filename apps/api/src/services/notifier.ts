import { PROJECT_ROLE_LABELS, type ProjectRole, type SendEmailJob } from '@teevrakarya/shared';
import type { AppDeps } from './types';

interface Recipient {
  name: string;
  email: string;
}

/**
 * Builds email jobs and puts them on the queue. The worker renders and sends them,
 * so a slow mail server never slows down an API request.
 */
export function createNotifier({ env, queue, logger }: Pick<AppDeps, 'env' | 'queue' | 'logger'>) {
  function link(path: string, params: Record<string, string> = {}): string {
    const url = new URL(path, env.WEB_URL);
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    return url.toString();
  }

  /** Account emails must not fail the request; the user can ask for another one. */
  async function sendQuietly(job: SendEmailJob): Promise<void> {
    try {
      await queue.enqueue('email.send', job);
    } catch (error) {
      logger.error({ err: error, template: job.template }, 'Could not queue email');
    }
  }

  return {
    verifyEmail(user: Recipient, token: string) {
      return sendQuietly({
        template: 'verify_email',
        to: user.email,
        data: { name: user.name, url: link('/verify-email', { token }) },
      });
    },

    resetPassword(user: Recipient, token: string) {
      return sendQuietly({
        template: 'reset_password',
        to: user.email,
        data: { name: user.name, url: link('/reset-password', { token }) },
      });
    },

    passwordChanged(user: Recipient & { timezone: string }) {
      return sendQuietly({
        template: 'password_changed',
        to: user.email,
        data: { name: user.name, changedAt: new Date().toISOString(), timeZone: user.timezone },
      });
    },

    /** Invites throw on failure so the inviter knows the email did not go out. */
    invite(input: {
      to: string;
      token: string;
      role: ProjectRole;
      inviterName: string;
      projectName: string;
      workspaceName: string;
      expiresAt: Date;
    }) {
      return queue.enqueue('email.send', {
        template: 'invite',
        to: input.to,
        data: {
          inviterName: input.inviterName,
          projectName: input.projectName,
          workspaceName: input.workspaceName,
          roleLabel: PROJECT_ROLE_LABELS[input.role],
          url: link(`/invite/${input.token}`),
          expiresAt: input.expiresAt.toISOString(),
        },
      });
    },
  };
}

export type Notifier = ReturnType<typeof createNotifier>;
