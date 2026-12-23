/**
 * API and worker in one process. Render's free tier has no background workers,
 * so production runs this; locally the two run separately with `npm run dev`.
 */
import { loadDotEnv } from '@teevrakarya/api/load-dotenv';
import { createQueue } from '@teevrakarya/api/queue';
import {
  connectDb,
  createApiServer,
  createLogger,
  disconnectDb,
  ensureIndexes,
  loadEnv,
} from '@teevrakarya/api/server';
import { createMailer } from './email/mailer';
import { loadWorkerEnv } from './env';
import { registerJobs } from './jobs';

loadDotEnv();
const apiEnv = loadEnv();
const workerEnv = loadWorkerEnv();
const logger = createLogger(apiEnv, 'teevrakarya');

await connectDb(apiEnv.MONGODB_URI, logger);
await ensureIndexes();

const queue = createQueue({
  driver: apiEnv.QUEUE_DRIVER,
  mongoUri: apiEnv.MONGODB_URI,
  redisUrl: apiEnv.REDIS_URL,
  logger,
  concurrency: workerEnv.WORKER_CONCURRENCY,
});
registerJobs(queue, { mailer: createMailer(workerEnv, logger), logger });
await queue.start();

const api = createApiServer({ env: apiEnv, logger, queue });
await api.listen(apiEnv.PORT);
logger.info(
  `API + worker ready on port ${apiEnv.PORT} (queue: ${queue.driver}, email: ${workerEnv.EMAIL_PROVIDER})`,
);

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info(`${signal} received, shutting down`);
  await api.close();
  await queue.close();
  await disconnectDb();
  process.exit(0);
}
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
