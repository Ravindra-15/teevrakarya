import http from 'node:http';
import type { Logger } from 'pino';
import { createApp } from './app';
import type { Env } from './config/env';
import type { GitHubGateway } from './github/gateway';
import type { FileStore } from './intake/storage';
import type { JobQueue } from './queue/types';
import { startOutboxRelay } from './realtime/outbox';
import { createSocketServer } from './realtime/socket-server';
import { createGoogleVerifier, type GoogleVerifier } from './services/google-verifier';
import { createSessionService } from './services/sessions';

export interface ApiServerOptions {
  env: Env;
  logger: Logger;
  queue: JobQueue;
  /** Leave out to build one from GOOGLE_CLIENT_ID; pass null to disable; tests pass a fake. */
  googleVerifier?: GoogleVerifier | null;
  /** Where screenshots are stored. Leave out to build one from FILE_STORAGE. */
  store?: FileStore;
  /** Forward live events written by a separate worker process (default true). */
  relayWorkerEvents?: boolean;
  /** GitHub: leave out to build one from the GITHUB_* settings; null turns it off. */
  github?: GitHubGateway | null;
}

/**
 * The HTTP server with live updates (Socket.io on /socket.io), reusable by the standalone API,
 * the combined API+worker process, tests and e2e runs.
 */
export function createApiServer(options: ApiServerOptions) {
  const googleVerifier =
    options.googleVerifier !== undefined
      ? options.googleVerifier
      : options.env.GOOGLE_CLIENT_ID
        ? createGoogleVerifier(options.env.GOOGLE_CLIENT_ID)
        : null;

  const { io, realtime, attach } = createSocketServer({
    env: options.env,
    sessions: createSessionService({ env: options.env }),
    logger: options.logger,
  });
  const app = createApp({
    env: options.env,
    logger: options.logger,
    queue: options.queue,
    googleVerifier,
    realtime,
    store: options.store,
    ...(options.github !== undefined ? { github: options.github } : {}),
  });
  const server = http.createServer(app);
  attach(server);
  const stopRelay =
    options.relayWorkerEvents === false
      ? () => Promise.resolve()
      : startOutboxRelay(realtime, options.logger);

  return {
    app,
    server,
    io,
    /** Live updates; a worker in the same process publishes through this directly. */
    realtime,
    listen(port: number = options.env.PORT, host?: string): Promise<void> {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          resolve();
        });
      });
    },
    /** Closes live connections first, then the HTTP server. */
    async close(): Promise<void> {
      await stopRelay();
      await new Promise<void>((resolve) => {
        void io.close(() => resolve());
      });
    },
  };
}

export type ApiServer = ReturnType<typeof createApiServer>;
export { loadDotEnv } from './config/load-dotenv';
export { loadEnv, parseEnv, type Env } from './config/env';
export { createLogger } from './config/logger';
export { connectDb, disconnectDb, ensureIndexes } from './db/connect';
export type { GoogleVerifier } from './services/google-verifier';
