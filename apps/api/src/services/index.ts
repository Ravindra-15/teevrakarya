import { registerWithInvite } from './accounts';
import { createAuthService } from './auth';
import { createCommentService } from './comments';
import { createGoogleAuthService } from './google';
import { createHistoryService } from './history';
import { createInviteService } from './invites';
import { createMeetingService } from './meetings';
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
  const notifier = createNotifier(deps);
  const sessions = createSessionService({ env: deps.env });
  return {
    notifier,
    sessions,
    accounts: { registerWithInvite },
    auth: createAuthService({ notifier, sessions }),
    profile: createProfileService(),
    google: createGoogleAuthService({ env: deps.env, verifier: deps.googleVerifier }),
    invites: createInviteService({ notifier }),
    workspaces: createWorkspaceService(),
    projects: createProjectService(),
    privacy: createPrivacyService({ sessions }),
    requests: createRequestService(),
    comments: createCommentService(),
    meetings: createMeetingService(),
    history: createHistoryService(),
  };
}

export type Services = ReturnType<typeof createServices>;
