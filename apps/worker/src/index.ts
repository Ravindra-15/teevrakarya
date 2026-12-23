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
import { scheduleCatchUps } from '@teevrakarya/api/github';
import { createWorkerCodeProcessor, gatewayFromEnv } from './code';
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
// A separate process: live updates go through the MongoDB outbox to the API.
const realtime = createOutboxRealtime(logger);
const processFeedback = createIntakeProcessor({
  store: createFileStore(env),
  reader,
  ai: createAiAdapter(env),
  realtime,
  logger,
});
const gateway = gatewayFromEnv(env);
const code = createWorkerCodeProcessor({
  gateway,
  queue,
  realtime,
  logger,
  webUrl: env.WEB_URL,
  githubWebUrl: env.GITHUB_WEB_URL,
});
registerJobs(queue, { mailer, logger, processFeedback, code });
await queue.start();
// GitHub does not resend events missed while we were down: catch up every repository.
if (gateway) {
  const count = await scheduleCatchUps(queue, logger);
  if (count) logger.info(`Catching up ${count} GitHub repositories`);
}
logger.info(
  `Worker ready (queue: ${queue.driver}, email: ${mailer.name}, AI: ${env.AI_PROVIDER}, OCR: ${env.OCR_ENABLED ? 'on' : 'off'}, files: ${env.FILE_STORAGE}, GitHub: ${gateway ? 'on' : 'off'})`,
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
