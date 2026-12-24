/**
 * API and worker in one process. Render's free tier has no background workers,
 * so production runs this; locally the two run separately with `npm run dev`.
 */
import { scheduleCatchUps } from '@teevrakarya/api/github';
import { createReleasePolisher } from '@teevrakarya/api/assistant';
import {
  createAiAdapter,
  createAttachmentChecker,
  createFileStore,
  createIntakeProcessor,
} from '@teevrakarya/api/intake';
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
import {
  createWorkerAssistant,
  createWorkerCodeProcessor,
  embedderFromEnv,
  gatewayFromEnv,
  intakeSimilarity,
} from './code';
import { registerJobs } from './jobs';
import { createTesseractReader } from './ocr';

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
const store = createFileStore(apiEnv);
const gateway = gatewayFromEnv(apiEnv);
const api = createApiServer({ env: apiEnv, logger, queue, store, github: gateway });
const reader = workerEnv.OCR_ENABLED ? createTesseractReader(logger) : null;
const embedder = embedderFromEnv(workerEnv.EMBEDDINGS, { cacheDir: workerEnv.MODELS_DIR, logger });
const ai = createAiAdapter(workerEnv);
registerJobs(queue, {
  mailer: createMailer(workerEnv, logger),
  logger,
  portal: {
    checkAttachments: createAttachmentChecker({ store, reader, realtime: api.realtime, logger }),
    polishReleaseNote: createReleasePolisher({ ai, realtime: api.realtime, logger }),
  },
  // Same process as the API: live updates go straight to Socket.io.
  processFeedback: createIntakeProcessor({
    store,
    reader,
    ai,
    realtime: api.realtime,
    logger,
    similarity: intakeSimilarity(embedder, workerEnv.VECTOR_SEARCH),
  }),
  code: createWorkerCodeProcessor({
    gateway,
    queue,
    realtime: api.realtime,
    logger,
    webUrl: apiEnv.WEB_URL,
    githubWebUrl: apiEnv.GITHUB_WEB_URL,
    matchCommits: embedder !== null,
  }),
  assistant: createWorkerAssistant({
    embedder,
    vectorSearch: workerEnv.VECTOR_SEARCH,
    ai,
    realtime: api.realtime,
    logger,
    ...(workerEnv.AI_SUGGEST_THRESHOLD !== undefined
      ? { suggestThreshold: workerEnv.AI_SUGGEST_THRESHOLD }
      : {}),
  }),
});
await queue.start();
if (embedder) await queue.enqueue('ai.backfill', {});
if (gateway) await scheduleCatchUps(queue, logger);
await api.listen(apiEnv.PORT);
logger.info(
  `API + worker ready on port ${apiEnv.PORT} (queue: ${queue.driver}, email: ${workerEnv.EMAIL_PROVIDER}, AI: ${workerEnv.AI_PROVIDER}, OCR: ${workerEnv.OCR_ENABLED ? 'on' : 'off'}, files: ${apiEnv.FILE_STORAGE})`,
);

let stopping = false;
async function shutdown(signal: string) {
  if (stopping) return;
  stopping = true;
  logger.info(`${signal} received, shutting down`);
  await api.close();
  await queue.close();
  await reader?.close();
  await embedder?.close?.();
  await disconnectDb();
  process.exit(0);
}
process.once('SIGINT', () => void shutdown('SIGINT'));
process.once('SIGTERM', () => void shutdown('SIGTERM'));
