import { connectDb, disconnectDb } from '@teevrakarya/api/db';
import {
  createAiAdapter,
  createFileStore,
  createIntakeProcessor,
  createOutboxRealtime,
} from '@teevrakarya/api/intake';
import { loadDotEnv } from '@teevrakarya/api/load-dotenv';
import { createLogger } from '@teevrakarya/api/logger';
import { createQueue } from '@teevrakarya/api/queue';
import { createMailer } from './email/mailer';
import { loadWorkerEnv } from './env';
import { registerJobs } from './jobs';
import { createTesseractReader } from './ocr';

loadDotEnv();
const env = loadWorkerEnv();
const logger = createLogger(env, 'worker');

// Intake jobs read and write app data, so the worker needs its own database connection.
await connectDb(env.MONGODB_URI, logger);

const queue = createQueue({
  driver: env.QUEUE_DRIVER,
  mongoUri: env.MONGODB_URI,
  redisUrl: env.REDIS_URL,
  logger,
  concurrency: env.WORKER_CONCURRENCY,
});
const mailer = createMailer(env, logger);
const reader = env.OCR_ENABLED ? createTesseractReader(logger) : null;
const processFeedback = createIntakeProcessor({
  store: createFileStore(env),
  reader,
  ai: createAiAdapter(env),
  // A separate process: live updates go through the MongoDB outbox to the API.
  realtime: createOutboxRealtime(logger),
  logger,
});
registerJobs(queue, { mailer, logger, processFeedback });
await queue.start();
logger.info(
  `Worker ready (queue: ${queue.driver}, email: ${mailer.name}, AI: ${env.AI_PROVIDER}, OCR: ${env.OCR_ENABLED ? 'on' : 'off'}, files: ${env.FILE_STORAGE})`,
);

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info(`${signal} received, finishing current jobs`);
  await queue.close();
  await reader?.close();
  await disconnectDb();
  process.exit(0);
}
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
