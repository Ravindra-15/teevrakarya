import { loadEnv } from './config/env';
import { loadDotEnv } from './config/load-dotenv';
import { createLogger } from './config/logger';
import { connectDb, disconnectDb, ensureIndexes } from './db/connect';
import { createQueue } from './queue';
import { createApiServer } from './server';

loadDotEnv();
const env = loadEnv();
const logger = createLogger(env, 'api');

await connectDb(env.MONGODB_URI, logger);
await ensureIndexes();

// The API only adds jobs; the worker process runs them.
const queue = createQueue({
  driver: env.QUEUE_DRIVER,
  mongoUri: env.MONGODB_URI,
  redisUrl: env.REDIS_URL,
  logger,
});
const api = createApiServer({ env, logger, queue });
await api.listen(env.PORT);
logger.info(`API ready on http://localhost:${env.PORT} (queue: ${queue.driver})`);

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
