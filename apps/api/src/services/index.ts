import { githubConfigured } from '../config/github-env';
import { createCodeAutomation } from '../github/automation';
import { createGitHubGateway, type GitHubGateway } from '../github/gateway';
import { createFileStore } from '../intake/storage';
import { registerWithInvite } from './accounts';
import { createAuthService } from './auth';
import { createAssistantService } from './assistant';
import { createCodeService } from './code';
import { createCommentService } from './comments';
import { createFeedbackService } from './feedback';
import { createGithubService } from './github';
import { createGoogleAuthService } from './google';
import { createHistoryService } from './history';
import { createInviteService } from './invites';
import { createMcpTokenService } from './mcp-tokens';
import { createMeetingService } from './meetings';
import { createNotificationService } from './notifications';
import { createNotifier } from './notifier';
import { createPortalService } from './portal';
import { createPrivacyService } from './privacy';
import { createProfileService } from './profile';
import { createProjectService } from './projects';
import { createReleaseService } from './releases';
import { createRequestService } from './requests';
import { createSessionService } from './sessions';
import type { AppDeps } from './types';
import { createWorkspaceService } from './workspaces';

function gatewayFrom(deps: AppDeps): GitHubGateway | null {
  if (deps.github !== undefined) return deps.github;
  const env = deps.env;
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

/** Wires the services together. Controllers receive this object; nothing reaches for globals. */
export function createServices(deps: AppDeps) {
  const { realtime } = deps;
  const notifier = createNotifier(deps);
  const sessions = createSessionService({ env: deps.env, realtime });
  const notifications = createNotificationService({ ...deps, realtime });
  const store = deps.store ?? createFileStore(deps.env);
  const mcpTokens = createMcpTokenService();
  const requests = createRequestService({
    realtime,
    notifications,
    // Keep embeddings fresh for AI matching and the assistant (the worker computes them).
    onContentChanged: (request) => {
      if (deps.env.EMBEDDINGS === 'off') return;
      deps.queue
        .enqueue('ai.embed_request', { requestId: request.id })
        .catch((error: unknown) =>
          deps.logger.warn({ err: error }, 'Could not queue an embedding'),
        );
    },
  });
  const gateway = gatewayFrom(deps);
  const automation = createCodeAutomation({ realtime, notifications, logger: deps.logger });
  return {
    notifier,
    sessions,
    notifications,
    accounts: {
      /** Sign-up from an invite link; the project's member list updates live. */
      async registerWithInvite(...args: Parameters<typeof registerWithInvite>) {
        const result = await registerWithInvite(...args);
        realtime.toProject(result.projectId, 'all', 'members.changed', {
          projectId: result.projectId,
        });
        return result;
      },
    },
    auth: createAuthService({ notifier, sessions, mcpTokens }),
    profile: createProfileService(),
    google: createGoogleAuthService({ env: deps.env, verifier: deps.googleVerifier, realtime }),
    invites: createInviteService({ notifier, realtime }),
    workspaces: createWorkspaceService({ realtime }),
    projects: createProjectService({ realtime }),
    privacy: createPrivacyService({ sessions }),
    requests,
    feedback: createFeedbackService({
      env: deps.env,
      queue: deps.queue,
      store,
      realtime,
      requests,
      logger: deps.logger,
    }),
    comments: createCommentService({
      realtime,
      notifications,
      queue: deps.queue,
      store,
      secret: deps.env.JWT_ACCESS_SECRET,
      logger: deps.logger,
    }),
    meetings: createMeetingService({ realtime }),
    mcpTokens,
    portal: createPortalService(),
    releases: createReleaseService({ queue: deps.queue, realtime, notifications }),
    history: createHistoryService(),
    github: createGithubService({
      gateway,
      queue: deps.queue,
      realtime,
      logger: deps.logger,
      webUrl: deps.env.GITHUB_WEB_URL,
    }),
    assistant: createAssistantService({ env: deps.env, queue: deps.queue, logger: deps.logger }),
    code: createCodeService({
      gateway,
      automation,
      logger: deps.logger,
      webUrl: deps.env.GITHUB_WEB_URL,
    }),
  };
}

export type Services = ReturnType<typeof createServices>;
