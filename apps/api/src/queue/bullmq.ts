import { parseJobPayload, type JobName, type JobPayload } from '@teevrakarya/shared';
import { Queue, Worker } from 'bullmq';
import type { Logger } from 'pino';
import { MAX_ATTEMPTS, RETRY_POLICY, type JobHandler, type JobQueue } from './types';

const QUEUE_NAME = 'teevrakarya';

type StoredHandler = (payload: unknown, attempt: number, id: string) => Promise<void>;

/** Queue stored in Redis (Docker locally, Upstash free tier when deployed). */
export class BullMqQueue implements JobQueue {
  readonly driver = 'bullmq' as const;
  private readonly queue: Queue;
  private worker: Worker | null = null;
  private readonly handlers = new Map<JobName, StoredHandler>();

  constructor(
    private readonly redisUrl: string,
    private readonly logger: Logger,
    private readonly concurrency = 5,
  ) {
    this.queue = new Queue(QUEUE_NAME, {
      connection: this.connection(),
      defaultJobOptions: {
        attempts: MAX_ATTEMPTS,
        backoff: { type: 'exponential', delay: RETRY_POLICY.baseDelayMs },
        removeOnComplete: { count: 1000 },
        removeOnFail: { count: 5000 },
      },
    });
    this.queue.on('error', (error) => logger.error({ err: error }, 'BullMQ queue error'));
  }

  private connection() {
    // Workers need maxRetriesPerRequest: null so blocking Redis calls never time out.
    return { url: this.redisUrl, maxRetriesPerRequest: null };
  }

  async enqueue<N extends JobName>(name: N, payload: JobPayload<N>): Promise<void> {
    await this.queue.add(name, parseJobPayload(name, payload));
  }

  process<N extends JobName>(name: N, handler: JobHandler<N>): void {
    this.handlers.set(name, (payload, attempt, id) =>
      handler(parseJobPayload(name, payload), { attempt, jobId: id, maxAttempts: MAX_ATTEMPTS }),
    );
  }

  start(): Promise<void> {
    this.worker = new Worker(
      QUEUE_NAME,
      async (job) => {
        const handler = this.handlers.get(job.name as JobName);
        if (!handler) throw new Error(`No handler registered for job "${job.name}"`);
        await handler(job.data, job.attemptsMade + 1, job.id ?? '');
      },
      { connection: this.connection(), concurrency: this.concurrency },
    );
    this.worker.on('failed', (job, error) =>
      this.logger.error({ err: error, job: job?.name, attempt: job?.attemptsMade }, 'Job failed'),
    );
    this.logger.info('BullMQ worker started');
    return Promise.resolve();
  }

  async close(): Promise<void> {
    await this.worker?.close();
    await this.queue.close();
  }
}
