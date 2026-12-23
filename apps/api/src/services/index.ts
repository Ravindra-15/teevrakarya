import { registerWithInvite } from './accounts';
import { createAuthService } from './auth';
import { createGoogleAuthService } from './google';
import { createInviteService } from './invites';
import { createNotifier } from './notifier';
import { createPrivacyService } from './privacy';
import { createProfileService } from './profile';
import { createProjectService } from './projects';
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
  };
}

export type Services = ReturnType<typeof createServices>;
