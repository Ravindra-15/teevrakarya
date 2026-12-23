import type { GithubEnv } from '@teevrakarya/api/github-env';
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
  });
}
