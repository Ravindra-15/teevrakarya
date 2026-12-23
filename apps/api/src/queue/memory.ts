import { parseJobPayload, type JobName, type JobPayload } from '@teevrakarya/shared';
import type { Logger } from 'pino';
import type { JobHandler, JobQueue } from './types';

export interface MemoryJob {
  id: string;
  name: JobName;
  payload: unknown;
}

type StoredHandler = (payload: unknown, attempt: number, id: string) => Promise<void>;

/**
 * In-process queue for tests and e2e runs. Jobs are kept in `jobs` so tests can read them
 * (for example to pull a verification link out of an email). After start(), each job runs
 * right away, with the same validation as the real drivers.
 */
export class MemoryQueue implements JobQueue {
  readonly driver = 'memory' as const;
  readonly jobs: MemoryJob[] = [];
  private readonly handlers = new Map<JobName, StoredHandler>();
  private started = false;
  private counter = 0;
  private running: Promise<void>[] = [];

  constructor(private readonly logger?: Logger) {}

  async enqueue<N extends JobName>(name: N, payload: JobPayload<N>): Promise<void> {
    const job: MemoryJob = {
      id: String((this.counter += 1)),
      name,
      payload: parseJobPayload(name, payload),
    };
    this.jobs.push(job);
    if (this.started) this.running.push(this.run(job));
    return Promise.resolve();
  }

  process<N extends JobName>(name: N, handler: JobHandler<N>): void {
    this.handlers.set(name, (payload, attempt, id) =>
      // No retries in memory: every run is the last one, so jobs use their fallbacks at once.
      handler(parseJobPayload(name, payload), { attempt, jobId: id, maxAttempts: 1 }),
    );
  }

  async start(): Promise<void> {
    this.started = true;
    await Promise.all(this.jobs.map((job) => this.run(job)));
  }

  /** Waits for jobs that are still running (tests and graceful shutdown). */
  async drain(): Promise<void> {
    const pending = this.running;
    this.running = [];
    await Promise.all(pending);
  }

  async close(): Promise<void> {
    await this.drain();
  }

  private async run(job: MemoryJob): Promise<void> {
    const handler = this.handlers.get(job.name);
    if (!handler) return;
    try {
      await handler(job.payload, 1, job.id);
    } catch (error) {
      this.logger?.error({ err: error, job: job.name }, 'Job failed');
    }
  }
}
