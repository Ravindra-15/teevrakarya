import { MongoBackend } from '@agendajs/mongo-backend';
import { parseJobPayload, type JobName, type JobPayload } from '@teevrakarya/shared';
import { Agenda, exponential } from 'agenda';
import type { Logger } from 'pino';
import { MAX_ATTEMPTS, RETRY_POLICY, type JobHandler, type JobQueue } from './types';

/** Queue stored in MongoDB. No Redis needed, so it suits free hosting. */
export class AgendaQueue implements JobQueue {
  readonly driver = 'agenda' as const;
  private readonly agenda: Agenda;

  constructor(
    mongoUri: string,
    private readonly logger: Logger,
    private readonly concurrency = 5,
  ) {
    this.agenda = new Agenda({
      backend: new MongoBackend({ address: mongoUri, collection: 'agendaJobs' }),
      processEvery: '3 seconds',
      defaultConcurrency: concurrency,
      removeOnComplete: true,
    });
    this.agenda.on('error', (error) => logger.error({ err: error }, 'Agenda error'));
    this.agenda.on('retry exhausted', (error, job) =>
      logger.error({ err: error, job: job.attrs.name }, 'Job failed after all retries'),
    );
  }

  async enqueue<N extends JobName>(name: N, payload: JobPayload<N>): Promise<void> {
    const data = parseJobPayload(name, payload);
    await this.agenda.ready;
    await this.agenda.now(name, data);
  }

  process<N extends JobName>(name: N, handler: JobHandler<N>): void {
    this.agenda.define(
      name,
      async (job) => {
        const payload = parseJobPayload(name, job.attrs.data);
        await handler(payload, {
          jobId: String(job.attrs._id ?? ''),
          attempt: (job.attrs.failCount ?? 0) + 1,
          maxAttempts: MAX_ATTEMPTS,
        });
      },
      {
        concurrency: this.concurrency,
        backoff: exponential({
          delay: RETRY_POLICY.baseDelayMs,
          factor: 2,
          maxRetries: RETRY_POLICY.maxRetries,
        }),
      },
    );
  }

  async start(): Promise<void> {
    await this.agenda.ready;
    await this.agenda.start();
    this.logger.info('Agenda queue started');
  }

  async close(): Promise<void> {
    await this.agenda.stop(true);
  }
}
