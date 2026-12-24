import { maskEmail } from '@teevrakarya/shared';
import type { AssistantProcessor, PolishReleaseNote } from '@teevrakarya/api/assistant';
import type { CodeProcessor } from '@teevrakarya/api/github';
import type { CheckAttachments, ProcessFeedback } from '@teevrakarya/api/intake';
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
  /** Embeddings, suggested links and assistant answers (see @teevrakarya/api/assistant). */
  assistant: Pick<AssistantProcessor, 'embedRequest' | 'backfill' | 'matchCommits' | 'answer'>;
  /** Phase 7: comment screenshot checks and release notes polishing. */
  portal: {
    checkAttachments: CheckAttachments;
    polishReleaseNote: PolishReleaseNote;
  };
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

  queue.process('ai.embed_request', async (payload) => {
    await deps.assistant.embedRequest(payload.requestId);
  });

  queue.process('ai.backfill', async (payload) => {
    const count = await deps.assistant.backfill(payload.projectId);
    if (count) deps.logger.info({ count }, 'Embedded requests');
  });

  queue.process('ai.match_commits', async (payload) => {
    const count = await deps.assistant.matchCommits(payload.repositoryId, payload.shas);
    if (count) deps.logger.info({ count, repositoryId: payload.repositoryId }, 'Suggested links');
  });

  queue.process('ai.answer', async (payload, meta) => {
    await deps.assistant.answer(payload.answerId, meta);
  });

  queue.process('comment.check_attachments', async (payload) => {
    const held = await deps.portal.checkAttachments(payload.commentId);
    if (held) deps.logger.info({ commentId: payload.commentId, held }, 'Screenshots held back');
  });

  queue.process('ai.release_notes', async (payload, meta) => {
    await deps.portal.polishReleaseNote(payload.releaseNoteId, meta);
  });
}
