/**
 * Full backend for Playwright: throwaway MongoDB, API and worker in one process,
 * emails written to .data/e2e-outbox so tests can click the links. Never used in production.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createFakeGitHub } from '@teevrakarya/api/github';
import {
  createAttachmentChecker,
  createDatabaseStore,
  createIntakeProcessor,
} from '@teevrakarya/api/intake';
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
import { createWorkerAssistant, createWorkerCodeProcessor, intakeSimilarity } from './code';
import { createHashingEmbedder, createReleasePolisher } from '@teevrakarya/api/assistant';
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
  RATE_LIMIT_ASSISTANT: '100000',
  AI_FEEDBACK_PER_HOUR: '1000',
  AI_ASK_PER_HOUR: '1000',
  EMBEDDINGS: 'hashing',
  // A fake GitHub App: the browser tests sign webhooks with this secret.
  GITHUB_APP_ID: '1',
  GITHUB_APP_SLUG: 'teevrakarya-e2e',
  GITHUB_APP_PRIVATE_KEY: '-----BEGIN RSA PRIVATE KEY-----\nfake\n-----END RSA PRIVATE KEY-----',
  GITHUB_APP_CLIENT_ID: 'Iv1.e2e',
  GITHUB_APP_CLIENT_SECRET: 'e2e-client-secret',
  GITHUB_WEBHOOK_SECRET:
    process.env.E2E_GITHUB_WEBHOOK_SECRET ?? 'e2e-github-webhook-secret-0123456789',
});

// What the fake GitHub account can see: three repositories (the admin one belongs to the
// assistant test, so the specs never compete for a repository), one commit already on main.
const github = createFakeGitHub({ webUrl });
github.addInstallation(
  {
    id: 101,
    accountLogin: 'verma-digital',
    accountId: 77,
    accountType: 'Organization',
    suspended: false,
  },
  [
    { id: 9001, fullName: 'verma-digital/shopkart-web', private: true, defaultBranch: 'main' },
    { id: 9002, fullName: 'verma-digital/shopkart-api', private: true, defaultBranch: 'main' },
    { id: 9003, fullName: 'verma-digital/shopkart-admin', private: true, defaultBranch: 'main' },
  ],
);
github.addCommit('verma-digital/shopkart-web', 'main', {
  sha: 'a1b2c3d4e5f60718293a4b5c6d7e8f9012345678',
  message: 'TK-1: fix the coupon total at checkout',
  authorName: 'Neha Gupta',
  authorLogin: 'neha-dev',
  committedAt: '2026-12-22T10:00:00Z',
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
const api = createApiServer({
  env,
  logger,
  queue,
  googleVerifier: null,
  store,
  github: github.gateway,
});
// Real OCR with the bundled English data; AI stays off, so drafts come from the plain splitter.
const reader = createTesseractReader(logger);
// Word-hashing embeddings: no model download in browser tests.
const embedder = createHashingEmbedder();
registerJobs(queue, {
  mailer: createFileMailer(outbox),
  logger,
  portal: {
    checkAttachments: createAttachmentChecker({ store, reader, realtime: api.realtime, logger }),
    polishReleaseNote: createReleasePolisher({ ai: null, realtime: api.realtime, logger }),
  },
  processFeedback: createIntakeProcessor({
    store,
    reader,
    ai: null,
    realtime: api.realtime,
    logger,
    similarity: intakeSimilarity(embedder, 'memory'),
  }),
  code: createWorkerCodeProcessor({
    gateway: github.gateway,
    queue,
    realtime: api.realtime,
    logger,
    webUrl,
    githubWebUrl: 'https://github.com',
    matchCommits: true,
  }),
  // AI stays off: answers come from search and reports from the templates.
  assistant: createWorkerAssistant({
    embedder,
    vectorSearch: 'memory',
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
