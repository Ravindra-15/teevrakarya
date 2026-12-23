import type { Logger } from 'pino';
import { AgendaQueue } from './agenda';
import { BullMqQueue } from './bullmq';
import { MemoryQueue } from './memory';
import type { JobQueue, QueueDriver } from './types';

export * from './types';
export { MemoryQueue } from './memory';

export interface CreateQueueOptions {
  driver: QueueDriver;
  mongoUri: string;
  redisUrl: string;
  logger: Logger;
  concurrency?: number;
}

export function createQueue(options: CreateQueueOptions): JobQueue {
  switch (options.driver) {
    case 'agenda':
      return new AgendaQueue(options.mongoUri, options.logger, options.concurrency);
    case 'bullmq':
      return new BullMqQueue(options.redisUrl, options.logger, options.concurrency);
    case 'memory':
      return new MemoryQueue(options.logger);
  }
}
