import { Router } from 'express';
import type { Env } from '../config/env';
import { createAuthController } from '../controllers/auth.controller';
import { createInvitesController } from '../controllers/invites.controller';
import { createMeController } from '../controllers/me.controller';
import { createProjectsController } from '../controllers/projects.controller';
import { createWorkspacesController } from '../controllers/workspaces.controller';
import { isDbConnected } from '../db/connect';
import type { createAuthMiddleware } from '../middleware/auth';
import { requireCsrfHeader } from '../middleware/csrf';
import type { RateLimiters } from '../middleware/rate-limit';
import type { Services } from '../services';

interface RouterDeps {
  services: Services;
  env: Env;
  limiters: RateLimiters;
  auth: ReturnType<typeof createAuthMiddleware>;
}

/**
 * Every route in one place. Permission checks live in the services (so the same rules apply
 * to sockets, jobs and MCP later); routes add authentication, rate limits and CSRF guards.
 */
export function createApiRouter({ services, env, limiters, auth }: RouterDeps): Router {
  const { requireAuth, requireVerifiedEmail } = auth;
  const authController = createAuthController({ services, env });
  const me = createMeController({ services, env });
  const workspaces = createWorkspacesController({ services });
  const projects = createProjectsController({ services });
  const invites = createInvitesController({ services, auth: authController });

  const router = Router();

  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      database: isDbConnected() ? 'up' : 'down',
      time: new Date().toISOString(),
    });
  });

  // ---- Auth ----
  const authRouter = Router();
  authRouter.post('/register', limiters.auth, authController.register);
  authRouter.post('/login', limiters.auth, authController.login);
  authRouter.post('/refresh', limiters.refresh, requireCsrfHeader, authController.refresh);
  authRouter.post('/logout', requireCsrfHeader, authController.logout);
  authRouter.post('/verify-email', limiters.auth, authController.verifyEmail);
  authRouter.post(
    '/resend-verification',
    requireAuth,
    limiters.email,
    authController.resendVerification,
  );
  authRouter.post('/forgot-password', limiters.auth, authController.forgotPassword);
  authRouter.post('/reset-password', limiters.auth, authController.resetPassword);
  authRouter.post('/google', limiters.auth, authController.google);
  authRouter.post('/google/complete', limiters.auth, authController.googleComplete);
  router.use('/auth', authRouter);

  // ---- Current user ----
  const meRouter = Router();
  meRouter.get('/', me.get);
  meRouter.patch('/', me.update);
  meRouter.post('/change-password', limiters.auth, me.changePassword);
  meRouter.post('/logout-all', me.logoutAll);
  meRouter.get('/export', me.exportData);
  meRouter.post('/delete', limiters.auth, me.deleteAccount);
  router.use('/me', requireAuth, meRouter);

  // ---- Workspaces ----
  const workspacesRouter = Router();
  workspacesRouter.get('/', workspaces.list);
  workspacesRouter.post('/', requireVerifiedEmail, workspaces.create);
  workspacesRouter.get('/:workspaceId', workspaces.get);
  workspacesRouter.patch('/:workspaceId', workspaces.update);
  workspacesRouter.get('/:workspaceId/members', workspaces.members);
  workspacesRouter.patch('/:workspaceId/members/:userId', workspaces.changeMemberRole);
  workspacesRouter.delete('/:workspaceId/members/:userId', workspaces.removeMember);
  workspacesRouter.post('/:workspaceId/transfer-ownership', workspaces.transferOwnership);
  workspacesRouter.post('/:workspaceId/leave', workspaces.leave);
  workspacesRouter.get('/:workspaceId/projects', workspaces.projects);
  workspacesRouter.post('/:workspaceId/projects', requireVerifiedEmail, workspaces.createProject);
  router.use('/workspaces', requireAuth, workspacesRouter);

  // ---- Projects ----
  const projectsRouter = Router();
  projectsRouter.get('/', projects.list);
  projectsRouter.get('/:projectId', projects.get);
  projectsRouter.patch('/:projectId', projects.update);
  projectsRouter.get('/:projectId/members', projects.members);
  projectsRouter.patch('/:projectId/members/:userId', projects.changeMemberRole);
  projectsRouter.delete('/:projectId/members/:userId', projects.removeMember);
  projectsRouter.get('/:projectId/invites', projects.listInvites);
  projectsRouter.post(
    '/:projectId/invites',
    requireVerifiedEmail,
    limiters.email,
    projects.createInvite,
  );
  projectsRouter.post(
    '/:projectId/invites/:inviteId/resend',
    requireVerifiedEmail,
    limiters.email,
    projects.resendInvite,
  );
  projectsRouter.delete('/:projectId/invites/:inviteId', projects.revokeInvite);
  router.use('/projects', requireAuth, projectsRouter);

  // ---- Invite links (the token is the secret) ----
  const invitesRouter = Router();
  invitesRouter.get('/:token', limiters.auth, invites.preview);
  invitesRouter.post('/:token/register', limiters.auth, invites.register);
  invitesRouter.post('/:token/accept', requireAuth, invites.accept);
  router.use('/invites', invitesRouter);

  return router;
}
