import type { Logger } from 'pino';
import type { Env } from '../config/env';
import type { AuditVia } from '../models/events.model';
import type { GitHubGateway } from '../github/gateway';
import type { FileStore } from '../intake/storage';
import type { JobQueue } from '../queue/types';
import type { Realtime } from '../realtime/types';
import type { GoogleVerifier } from './google-verifier';

export type { AuditVia };

/** Where a change came from, for the audit and security logs. */
export interface RequestMeta {
  ip: string | null;
  userAgent: string | null;
  via: AuditVia;
}

export const SYSTEM_META: RequestMeta = { ip: null, userAgent: null, via: 'system' };

export interface AppDeps {
  env: Env;
  logger: Logger;
  queue: JobQueue;
  /** null when Google sign-in is not configured. */
  googleVerifier: GoogleVerifier | null;
  /** Live updates (Socket.io). Tests pass a recording double. */
  realtime: Realtime;
  /** Where screenshots are stored. Leave out to build one from FILE_STORAGE. */
  store?: FileStore;
  /** GitHub: leave out to build one from the GITHUB_* settings; null turns it off; tests pass a fake. */
  github?: GitHubGateway | null;
}
