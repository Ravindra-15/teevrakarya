import { loadDotEnv } from '@teevrakarya/api/load-dotenv';
import { createLogger } from '@teevrakarya/api/logger';
import { createQueue } from '@teevrakarya/api/queue';
import { createMailer } from './email/mailer';
import { loadWorkerEnv } from './env';
import { registerJobs } from './jobs';

loadDotEnv();
const env = loadWorkerEnv();
const logger = createLogger(env, 'worker');

const queue = createQueue({
  driver: env.QUEUE_DRIVER,
  mongoUri: env.MONGODB_URI,
  redisUrl: env.REDIS_URL,
  logger,
  concurrency: env.WORKER_CONCURRENCY,
});
const mailer = createMailer(env, logger);
registerJobs(queue, { mailer, logger });
await queue.start();
logger.info(`Worker ready (queue: ${queue.driver}, email: ${mailer.name})`);

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info(`${signal} received, finishing current jobs`);
  await queue.close();
  process.exit(0);
}
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
