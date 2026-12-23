import { createFileStore } from '../intake/storage';
import { registerWithInvite } from './accounts';
import { createAuthService } from './auth';
import { createCommentService } from './comments';
import { createFeedbackService } from './feedback';
import { createGoogleAuthService } from './google';
import { createHistoryService } from './history';
import { createInviteService } from './invites';
import { createMeetingService } from './meetings';
import { createNotificationService } from './notifications';
import { createNotifier } from './notifier';
import { createPrivacyService } from './privacy';
import { createProfileService } from './profile';
import { createProjectService } from './projects';
import { createRequestService } from './requests';
import { createSessionService } from './sessions';
import type { AppDeps } from './types';
import { createWorkspaceService } from './workspaces';

/** Wires the services together. Controllers receive this object; nothing reaches for globals. */
export function createServices(deps: AppDeps) {
  const { realtime } = deps;
  const notifier = createNotifier(deps);
  const sessions = createSessionService({ env: deps.env, realtime });
  const notifications = createNotificationService({ ...deps, realtime });
  const store = deps.store ?? createFileStore(deps.env);
  const requests = createRequestService({ realtime, notifications });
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
    auth: createAuthService({ notifier, sessions }),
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
    comments: createCommentService({ realtime, notifications }),
    meetings: createMeetingService({ realtime }),
    history: createHistoryService(),
  };
}

export type Services = ReturnType<typeof createServices>;
