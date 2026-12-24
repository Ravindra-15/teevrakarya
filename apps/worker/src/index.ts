import { connectDb, disconnectDb } from '@teevrakarya/api/db';
import { createReleasePolisher } from '@teevrakarya/api/assistant';
import {
  createAiAdapter,
  createAttachmentChecker,
  createFileStore,
  createIntakeProcessor,
  createOutboxRealtime,
} from '@teevrakarya/api/intake';
import { loadDotEnv } from '@teevrakarya/api/load-dotenv';
import { createLogger } from '@teevrakarya/api/logger';
import { createQueue } from '@teevrakarya/api/queue';
import { scheduleCatchUps } from '@teevrakarya/api/github';
import {
  createWorkerAssistant,
  createWorkerCodeProcessor,
  embedderFromEnv,
  gatewayFromEnv,
  intakeSimilarity,
} from './code';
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
const embedder = embedderFromEnv(env.EMBEDDINGS, { cacheDir: env.MODELS_DIR, logger });
const store = createFileStore(env);
const processFeedback = createIntakeProcessor({
  store,
  reader,
  ai: createAiAdapter(env),
  realtime,
  logger,
  similarity: intakeSimilarity(embedder, env.VECTOR_SEARCH),
});
const gateway = gatewayFromEnv(env);
const code = createWorkerCodeProcessor({
  gateway,
  queue,
  realtime,
  logger,
  webUrl: env.WEB_URL,
  githubWebUrl: env.GITHUB_WEB_URL,
  matchCommits: embedder !== null,
});
const assistant = createWorkerAssistant({
  embedder,
  vectorSearch: env.VECTOR_SEARCH,
  ai: createAiAdapter(env),
  realtime,
  logger,
  ...(env.AI_SUGGEST_THRESHOLD !== undefined ? { suggestThreshold: env.AI_SUGGEST_THRESHOLD } : {}),
});
const portal = {
  checkAttachments: createAttachmentChecker({ store, reader, realtime, logger }),
  polishReleaseNote: createReleasePolisher({ ai: createAiAdapter(env), realtime, logger }),
};
registerJobs(queue, { mailer, logger, processFeedback, code, assistant, portal });
await queue.start();
// Requests created before embeddings were on (or under another model) get theirs now.
if (embedder) await queue.enqueue('ai.backfill', {});
// GitHub does not resend events missed while we were down: catch up every repository.
if (gateway) {
  const count = await scheduleCatchUps(queue, logger);
  if (count) logger.info(`Catching up ${count} GitHub repositories`);
}
logger.info(
  `Worker ready (queue: ${queue.driver}, email: ${mailer.name}, AI: ${env.AI_PROVIDER}, OCR: ${env.OCR_ENABLED ? 'on' : 'off'}, files: ${env.FILE_STORAGE}, GitHub: ${gateway ? 'on' : 'off'}, embeddings: ${env.EMBEDDINGS})`,
);

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info(`${signal} received, finishing current jobs`);
  await queue.close();
  await reader?.close();
  await embedder?.close?.();
  await disconnectDb();
  process.exit(0);
}
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
