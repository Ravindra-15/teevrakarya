import { maskEmail } from '@teevrakarya/shared';
import type { CodeProcessor } from '@teevrakarya/api/github';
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
  /** GitHub deliveries, first-connect imports and catch-ups (see @teevrakarya/api/github). */
  code: Pick<CodeProcessor, 'processDelivery' | 'importRepository' | 'catchUpRepository'>;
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

  queue.process('github.webhook', async (payload, meta) => {
    await deps.code.processDelivery(payload.deliveryId, meta);
  });

  queue.process('github.import', async (payload, meta) => {
    await deps.code.importRepository(payload.repositoryId, meta);
    deps.logger.info({ repositoryId: payload.repositoryId }, 'Repository imported');
  });

  queue.process('github.catch_up', async (payload, meta) => {
    await deps.code.catchUpRepository(payload.repositoryId, meta);
  });
}
