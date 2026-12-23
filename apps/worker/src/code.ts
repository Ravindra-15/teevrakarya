import type { EmbeddingMode } from '@teevrakarya/api/assistant-env';
import {
  createAssistantProcessor,
  createHashingEmbedder,
  createVectorSearch,
  type Embedder,
} from '@teevrakarya/api/assistant';
import type { GithubEnv } from '@teevrakarya/api/github-env';
import type { AiAdapter } from '@teevrakarya/shared';
import {
  createCodeProcessor,
  createGitHubGateway,
  githubConfigured,
  type GitHubGateway,
  type Realtime,
} from '@teevrakarya/api/github';
import type { JobQueue } from '@teevrakarya/api/queue';
import { createNotificationService } from '@teevrakarya/api/notifications';
import type { Logger } from 'pino';
import { createTransformersEmbedder, type LocalEmbedder } from './embedder';

/** The real GitHub App client when it is configured, otherwise none (tracking is off). */
export function gatewayFromEnv(env: GithubEnv): GitHubGateway | null {
  if (
    !githubConfigured(env) ||
    !env.GITHUB_APP_ID ||
    !env.GITHUB_APP_SLUG ||
    !env.GITHUB_APP_PRIVATE_KEY ||
    !env.GITHUB_APP_CLIENT_ID ||
    !env.GITHUB_APP_CLIENT_SECRET
  ) {
    return null;
  }
  return createGitHubGateway({
    GITHUB_APP_ID: env.GITHUB_APP_ID,
    GITHUB_APP_SLUG: env.GITHUB_APP_SLUG,
    GITHUB_APP_PRIVATE_KEY: env.GITHUB_APP_PRIVATE_KEY,
    GITHUB_APP_CLIENT_ID: env.GITHUB_APP_CLIENT_ID,
    GITHUB_APP_CLIENT_SECRET: env.GITHUB_APP_CLIENT_SECRET,
    GITHUB_API_URL: env.GITHUB_API_URL,
    GITHUB_WEB_URL: env.GITHUB_WEB_URL,
  });
}

/** GitHub processing for the worker: links, automatic moves and the notifications they send. */
export function createWorkerCodeProcessor(deps: {
  gateway: GitHubGateway | null;
  queue: JobQueue;
  realtime: Realtime;
  logger: Logger;
  webUrl: string;
  githubWebUrl: string;
  /** Commits that mention no request are queued for AI matching only when embeddings are on. */
  matchCommits: boolean;
}) {
  const notifications = createNotificationService({
    env: { WEB_URL: deps.webUrl },
    queue: deps.queue,
    logger: deps.logger,
    realtime: deps.realtime,
  });
  return createCodeProcessor({
    gateway: deps.gateway,
    realtime: deps.realtime,
    logger: deps.logger,
    notifications,
    webUrl: deps.githubWebUrl,
    ...(deps.matchCommits ? { queue: deps.queue } : {}),
  });
}

/** The embedder EMBEDDINGS asks for: the local model, the hashing one, or none. */
export function embedderFromEnv(
  mode: EmbeddingMode,
  options: { cacheDir: string; logger: Logger },
): (Embedder & Partial<Pick<LocalEmbedder, 'close'>>) | null {
  if (mode === 'off') return null;
  if (mode === 'hashing') return createHashingEmbedder();
  return createTransformersEmbedder(options);
}

/** Lets feedback intake find duplicates by meaning; null when embeddings are off. */
export function intakeSimilarity(embedder: Embedder | null, vectorSearch: 'memory' | 'atlas') {
  return embedder ? { embedder, vectors: createVectorSearch(vectorSearch) } : null;
}

export function createWorkerAssistant(deps: {
  embedder: Embedder | null;
  vectorSearch: 'memory' | 'atlas';
  ai: AiAdapter | null;
  realtime: Realtime;
  logger: Logger;
  suggestThreshold?: number;
}) {
  return createAssistantProcessor({
    embedder: deps.embedder,
    vectors: createVectorSearch(deps.vectorSearch),
    ai: deps.ai,
    realtime: deps.realtime,
    logger: deps.logger,
    ...(deps.suggestThreshold !== undefined ? { suggestThreshold: deps.suggestThreshold } : {}),
  });
}
