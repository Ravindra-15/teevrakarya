import http from 'node:http';
import type { Logger } from 'pino';
import { createApp } from './app';
import type { Env } from './config/env';
import type { JobQueue } from './queue/types';
import { createGoogleVerifier, type GoogleVerifier } from './services/google-verifier';

export interface ApiServerOptions {
  env: Env;
  logger: Logger;
  queue: JobQueue;
  /** Leave out to build one from GOOGLE_CLIENT_ID; pass null to disable; tests pass a fake. */
  googleVerifier?: GoogleVerifier | null;
}

/** The HTTP server, reusable by the standalone API, the combined API+worker process and e2e runs. */
export function createApiServer(options: ApiServerOptions) {
  const googleVerifier =
    options.googleVerifier !== undefined
      ? options.googleVerifier
      : options.env.GOOGLE_CLIENT_ID
        ? createGoogleVerifier(options.env.GOOGLE_CLIENT_ID)
        : null;

  const app = createApp({
    env: options.env,
    logger: options.logger,
    queue: options.queue,
    googleVerifier,
  });
  const server = http.createServer(app);

  return {
    app,
    server,
    listen(port: number = options.env.PORT, host?: string): Promise<void> {
      return new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          resolve();
        });
      });
    },
    close(): Promise<void> {
      return new Promise((resolve, reject) => {
        if (!server.listening) {
          resolve();
          return;
        }
        server.close((error) => (error ? reject(error) : resolve()));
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
