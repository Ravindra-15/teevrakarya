/**
 * Full backend for Playwright: throwaway MongoDB, API and worker in one process,
 * emails written to .data/e2e-outbox so tests can click the links. Never used in production.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createIntakeProcessor, createDatabaseStore } from '@teevrakarya/api/intake';
import { createQueue } from '@teevrakarya/api/queue';
import {
  connectDb,
  createApiServer,
  createLogger,
  disconnectDb,
  ensureIndexes,
  parseEnv,
} from '@teevrakarya/api/server';
import { MongoMemoryReplSet } from 'mongodb-memory-server-core';
import { createFileMailer } from './email/mailer';
import { registerJobs } from './jobs';
import { createTesseractReader } from './ocr';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const outbox = path.join(repoRoot, '.data', 'e2e-outbox');
const port = Number(process.env.E2E_API_PORT ?? 4100);
const webUrl = process.env.E2E_WEB_URL ?? 'http://localhost:5174';

function installedMongod(): string | undefined {
  if (process.platform !== 'win32') return undefined;
  const base = 'C:\\Program Files\\MongoDB\\Server';
  if (!existsSync(base)) return undefined;
  for (const version of readdirSync(base).sort((a, b) =>
    b.localeCompare(a, undefined, { numeric: true }),
  )) {
    const candidate = path.join(base, version, 'bin', 'mongod.exe');
    if (existsSync(candidate)) return candidate;
  }
  return undefined;
}

rmSync(outbox, { recursive: true, force: true });
mkdirSync(outbox, { recursive: true });

const systemBinary = installedMongod();
const replSet = await MongoMemoryReplSet.create({
  replSet: { count: 1, storageEngine: 'wiredTiger' },
  ...(systemBinary ? { binary: { systemBinary } } : {}),
});

const env = parseEnv({
  NODE_ENV: 'test',
  PORT: String(port),
  MONGODB_URI: replSet.getUri('teevrakarya_e2e'),
  WEB_URL: webUrl,
  CORS_ORIGINS: webUrl,
  JWT_ACCESS_SECRET: randomBytes(48).toString('base64url'),
  QUEUE_DRIVER: 'memory',
  RATE_LIMIT_GLOBAL: '100000',
  RATE_LIMIT_AUTH: '100000',
  RATE_LIMIT_REFRESH: '100000',
  RATE_LIMIT_EMAIL: '100000',
  RATE_LIMIT_WRITE: '100000',
  RATE_LIMIT_UPLOAD: '100000',
  AI_FEEDBACK_PER_HOUR: '1000',
});
const logger = createLogger({ NODE_ENV: 'production', LOG_LEVEL: 'warn' }, 'e2e');

await connectDb(env.MONGODB_URI, logger);
await ensureIndexes();
const queue = createQueue({
  driver: 'memory',
  mongoUri: env.MONGODB_URI,
  redisUrl: env.REDIS_URL,
  logger,
});
const store = createDatabaseStore();
const api = createApiServer({ env, logger, queue, googleVerifier: null, store });
// Real OCR with the bundled English data; AI stays off, so drafts come from the plain splitter.
const reader = createTesseractReader(logger);
registerJobs(queue, {
  mailer: createFileMailer(outbox),
  logger,
  processFeedback: createIntakeProcessor({
    store,
    reader,
    ai: null,
    realtime: api.realtime,
    logger,
  }),
});
await queue.start();
await api.listen(port, '127.0.0.1');
console.log(`E2E backend ready on http://127.0.0.1:${port} (outbox: ${outbox})`);

async function shutdown() {
  await api.close();
  await queue.close();
  await reader.close();
  await disconnectDb();
  await replSet.stop();
  process.exit(0);
}
process.once('SIGINT', () => void shutdown());
process.once('SIGTERM', () => void shutdown());
