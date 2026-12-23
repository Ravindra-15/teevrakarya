import { maskEmail } from '@teevrakarya/shared';
import type { ProcessFeedback } from '@teevrakarya/api/intake';
import type { JobQueue } from '@teevrakarya/api/queue';
import type { Logger } from 'pino';
import type { Mailer } from './email/mailer';
import { renderEmail } from './email/templates';

export interface WorkerJobDeps {
  mailer: Mailer;
  logger: Logger;
  /** Reads screenshots and splits feedback into drafts (see @teevrakarya/api/intake). */
  processFeedback: ProcessFeedback;
}

/** Registers every job handler the worker runs. Payloads arrive already validated by the queue. */
export function registerJobs(queue: JobQueue, deps: WorkerJobDeps): void {
  queue.process('email.send', async (payload, meta) => {
    const message = renderEmail(payload);
    await deps.mailer.send({ to: payload.to, ...message });
    // Log the template and a masked address, never the full email or its links.
    deps.logger.info(
      { template: payload.template, to: maskEmail(payload.to), attempt: meta.attempt },
      'Email sent',
    );
  });

  queue.process('feedback.process', async (payload, meta) => {
    await deps.processFeedback(payload.feedbackId, meta);
    deps.logger.info({ feedbackId: payload.feedbackId, attempt: meta.attempt }, 'Feedback read');
  });
}
