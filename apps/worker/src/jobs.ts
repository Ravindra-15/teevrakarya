import { maskEmail } from '@teevrakarya/shared';
import type { JobQueue } from '@teevrakarya/api/queue';
import type { Logger } from 'pino';
import type { Mailer } from './email/mailer';
import { renderEmail } from './email/templates';

/** Registers every job handler the worker runs. Payloads arrive already validated by the queue. */
export function registerJobs(queue: JobQueue, deps: { mailer: Mailer; logger: Logger }): void {
  queue.process('email.send', async (payload, meta) => {
    const message = renderEmail(payload);
    await deps.mailer.send({ to: payload.to, ...message });
    // Log the template and a masked address, never the full email or its links.
    deps.logger.info(
      { template: payload.template, to: maskEmail(payload.to), attempt: meta.attempt },
      'Email sent',
    );
  });
}
