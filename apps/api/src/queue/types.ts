import type { JobName, JobPayload } from '@teevrakarya/shared';

export type QueueDriver = 'agenda' | 'bullmq' | 'memory';

export interface JobMeta {
  jobId: string;
  /** 1 on the first run, 2 on the first retry, ... */
  attempt: number;
  /** Total runs allowed; on the last one, jobs fall back instead of failing again. */
  maxAttempts: number;
}

export type JobHandler<N extends JobName> = (
  payload: JobPayload<N>,
  meta: JobMeta,
) => Promise<void>;

/**
 * The one queue interface the app uses. Drivers:
 * - agenda: MongoDB only (works on free hosting with no Redis)
 * - bullmq: Redis (Docker locally)
 * - memory: tests and e2e runs
 */
export interface JobQueue {
  readonly driver: QueueDriver;
  enqueue<N extends JobName>(name: N, payload: JobPayload<N>): Promise<void>;
  /** Registers a handler. Only the worker calls this. */
  process<N extends JobName>(name: N, handler: JobHandler<N>): void;
  /** Starts running registered handlers. Only the worker calls this. */
  start(): Promise<void>;
  close(): Promise<void>;
}

/** Retry policy shared by every driver: up to 5 attempts with exponential backoff from 10 s. */
export const RETRY_POLICY = { maxRetries: 4, baseDelayMs: 10_000 } as const;
export const MAX_ATTEMPTS = RETRY_POLICY.maxRetries + 1;
