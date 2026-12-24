import { Router } from 'express';
import type { Env } from '../config/env';
import { createAssistantController } from '../controllers/assistant.controller';
import { createAuthController } from '../controllers/auth.controller';
import { createFeedbackController } from '../controllers/feedback.controller';
import { createPortalController } from '../controllers/portal.controller';
import { createGithubController } from '../controllers/github.controller';
import { createInvitesController } from '../controllers/invites.controller';
import { createMeController } from '../controllers/me.controller';
import { createNotificationsController } from '../controllers/notifications.controller';
import { createProjectsController } from '../controllers/projects.controller';
import { createRequestsController } from '../controllers/requests.controller';
import { createWorkspacesController } from '../controllers/workspaces.controller';
import { isDbConnected } from '../db/connect';
import type { createAuthMiddleware } from '../middleware/auth';
import { requireCsrfHeader } from '../middleware/csrf';
import { loadProjectAccess, requirePermission } from '../middleware/project-access';
import type { RateLimiters } from '../middleware/rate-limit';
import { acceptScreenshots } from '../middleware/uploads';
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
  const work = createRequestsController({ services });
  const notifications = createNotificationsController({ services });
  const feedback = createFeedbackController({ services });
  const portal = createPortalController({ services });
  const github = createGithubController({ services });
  const assistant = createAssistantController({ services });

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
  // Personal access tokens for the MCP server. Tokens can never manage tokens (see MCP_ROUTES).
  meRouter.get('/mcp-tokens', me.listMcpTokens);
  meRouter.post('/mcp-tokens', requireVerifiedEmail, limiters.write, me.createMcpToken);
  meRouter.delete('/mcp-tokens/:tokenId', me.revokeMcpToken);
  meRouter.get('/mcp-tokens/:tokenId/calls', me.mcpCalls);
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

  // ---- Requests, comments, meetings and history (project loaded once, permissions declared per route) ----
  const scoped = Router({ mergeParams: true });
  scoped.use(loadProjectAccess);
  scoped.get('/requests', requirePermission('project.view'), work.list);
  scoped.post(
    '/requests',
    requirePermission('request.submit', 'request.createInternal'),
    limiters.write,
    work.create,
  );
  scoped.get('/requests/:key', requirePermission('project.view'), work.get);
  scoped.patch('/requests/:key', requirePermission('project.view'), limiters.write, work.update);
  scoped.post(
    '/requests/:key/move',
    requirePermission(
      'request.move',
      'request.moveAssigned',
      'request.approveScope',
      'work.acceptOrReopen',
    ),
    limiters.write,
    work.move,
  );
  scoped.post('/requests/:key/confirm', requirePermission('request.confirm'), work.confirm);
  scoped.post('/requests/:key/archive', requirePermission('request.archive'), work.archive);
  scoped.get('/requests/:key/comments', requirePermission('project.view'), work.listComments);
  scoped.post(
    '/requests/:key/comments',
    requirePermission('project.view'),
    limiters.write,
    work.createComment,
  );
  scoped.patch(
    '/requests/:key/comments/:commentId',
    requirePermission('project.view'),
    work.updateComment,
  );
  // Permission and rate limit run before the upload is read, as for feedback.
  scoped.post(
    '/requests/:key/comments/:commentId/attachments',
    requirePermission('project.view'),
    limiters.upload,
    acceptScreenshots,
    portal.attach,
  );
  scoped.post(
    '/requests/:key/comments/:commentId/attachments/:uploadId/release',
    requirePermission('comment.moderate'),
    portal.releaseAttachment,
  );
  scoped.delete(
    '/requests/:key/comments/:commentId',
    requirePermission('project.view'),
    work.deleteComment,
  );
  scoped.get('/meetings', requirePermission('project.view'), work.listMeetings);
  // ---- Client portal, feature map and release notes (Phase 7) ----
  scoped.get('/progress', requirePermission('progress.viewSummary'), portal.progress);
  scoped.get('/map', requirePermission('progress.viewSummary'), portal.map);
  scoped.get('/release-notes', requirePermission('release.view'), portal.listReleases);
  scoped.get('/release-notes/:noteId', requirePermission('release.view'), portal.getRelease);
  scoped.post(
    '/release-notes',
    requirePermission('release.manage'),
    limiters.write,
    portal.createRelease,
  );
  scoped.patch(
    '/release-notes/:noteId',
    requirePermission('release.manage'),
    limiters.write,
    portal.updateRelease,
  );
  scoped.post(
    '/release-notes/:noteId/polish',
    requirePermission('release.manage'),
    limiters.assistant,
    portal.polishRelease,
  );
  scoped.post(
    '/release-notes/:noteId/publish',
    requirePermission('release.manage'),
    limiters.write,
    portal.publishRelease,
  );
  scoped.delete(
    '/release-notes/:noteId',
    requirePermission('release.manage'),
    portal.deleteRelease,
  );
  scoped.post('/meetings', requirePermission('meeting.manage'), work.createMeeting);
  scoped.patch('/meetings/:meetingId', requirePermission('meeting.manage'), work.updateMeeting);
  scoped.get(
    '/history',
    requirePermission(
      'history.viewAll',
      'history.viewCodeEvents',
      'history.viewOwnActions',
      'history.viewClientActions',
    ),
    work.history,
  );

  // ---- Feedback intake (who sees which batch is decided in the service) ----
  scoped.get(
    '/feedback',
    requirePermission('feedback.submit', 'feedback.viewAll', 'feedback.viewClient'),
    feedback.list,
  );
  // Permission and rate limit run before the upload is read, so nobody else can make us buffer it.
  scoped.post(
    '/feedback',
    requirePermission('feedback.submit'),
    limiters.upload,
    acceptScreenshots,
    feedback.submit,
  );
  scoped.get('/feedback/:feedbackId', requirePermission('project.view'), feedback.get);
  scoped.delete(
    '/feedback/:feedbackId',
    requirePermission('project.view'),
    limiters.write,
    feedback.remove,
  );
  scoped.post(
    '/feedback/:feedbackId/drafts/:draftId/create',
    requirePermission('feedback.submit'),
    limiters.write,
    feedback.createFromDraft,
  );
  scoped.post(
    '/feedback/:feedbackId/drafts/:draftId/discard',
    requirePermission('feedback.submit'),
    feedback.discardDraft,
  );
  scoped.post(
    '/feedback/:feedbackId/drafts/:draftId/restore',
    requirePermission('feedback.submit'),
    feedback.restoreDraft,
  );
  scoped.delete(
    '/feedback/:feedbackId/uploads/:uploadId',
    requirePermission('project.view'),
    limiters.write,
    feedback.deleteUpload,
  );
  scoped.post(
    '/feedback/:feedbackId/uploads/:uploadId/release',
    requirePermission('feedback.moderate'),
    feedback.releaseUpload,
  );

  // ---- GitHub and code (repository rights and developer limits are checked in the services) ----
  scoped.get('/github', requirePermission('code.view'), github.setup);
  scoped.post(
    '/github/install',
    requirePermission('repo.connect'),
    limiters.write,
    github.startInstall,
  );
  scoped.get('/github/repositories', requirePermission('repo.connect'), github.availableRepos);
  scoped.get('/repositories', requirePermission('code.view'), github.listRepos);
  scoped.post(
    '/repositories',
    requirePermission('repo.connect'),
    limiters.write,
    github.connectRepo,
  );
  scoped.patch(
    '/repositories/:repositoryId',
    requirePermission('repo.connect'),
    limiters.write,
    github.updateRepo,
  );
  scoped.post(
    '/repositories/:repositoryId/sync',
    requirePermission('repo.connect'),
    limiters.write,
    github.syncRepo,
  );
  scoped.delete(
    '/repositories/:repositoryId',
    requirePermission('repo.connect'),
    limiters.write,
    github.disconnectRepo,
  );
  scoped.patch(
    '/members/:userId/repositories',
    requirePermission('repo.connect'),
    limiters.write,
    github.setMemberRepos,
  );
  scoped.get('/commits', requirePermission('code.view'), github.recentCommits);
  scoped.get('/requests/:key/code', requirePermission('project.view'), github.requestCode);
  scoped.post(
    '/requests/:key/code',
    requirePermission('commit.link', 'commit.linkAssigned'),
    limiters.write,
    github.linkCode,
  );
  scoped.delete(
    '/requests/:key/code/:linkId',
    requirePermission('commit.link', 'commit.linkAssigned'),
    limiters.write,
    github.unlinkCode,
  );
  scoped.put(
    '/requests/:key/repositories/:repositoryId',
    requirePermission('commit.link'),
    limiters.write,
    github.setRepoNeed,
  );

  // ---- AI suggestions and the assistant (what goes into answers is decided by role in the job) ----
  scoped.get('/suggestions', requirePermission('code.view'), assistant.suggestions);
  scoped.post(
    '/requests/:key/suggestions/:linkId',
    requirePermission('commit.link', 'commit.linkAssigned'),
    limiters.write,
    assistant.decide,
  );
  scoped.get(
    '/assistant/answers',
    requirePermission('assistant.ask', 'report.daily'),
    assistant.list,
  );
  scoped.get(
    '/assistant/answers/:answerId',
    requirePermission('assistant.ask', 'report.daily'),
    assistant.get,
  );
  scoped.delete(
    '/assistant/answers',
    requirePermission('assistant.ask', 'report.daily'),
    assistant.clear,
  );
  scoped.post(
    '/assistant/questions',
    requirePermission('assistant.ask'),
    limiters.assistant,
    assistant.ask,
  );
  scoped.post(
    '/assistant/reports',
    requirePermission('report.daily'),
    limiters.assistant,
    assistant.report,
  );

  projectsRouter.use('/:projectId', scoped);

  router.use('/projects', requireAuth, projectsRouter);

  // ---- Back from installing the GitHub App (the person's GitHub access is checked in the service) ----
  router.post('/github/callback', requireAuth, limiters.auth, github.completeInstall);

  // ---- Screenshot files: signed, short-lived links (checked in the service) ----
  router.get('/files/:uploadId', feedback.readFile);

  // ---- Notifications (always the caller's own) ----
  const notificationsRouter = Router();
  notificationsRouter.get('/', notifications.list);
  notificationsRouter.post('/read', notifications.markRead);
  router.use('/notifications', requireAuth, notificationsRouter);

  // ---- Invite links (the token is the secret) ----
  const invitesRouter = Router();
  invitesRouter.get('/:token', limiters.auth, invites.preview);
  invitesRouter.post('/:token/register', limiters.auth, invites.register);
  invitesRouter.post('/:token/accept', requireAuth, invites.accept);
  router.use('/invites', invitesRouter);

  return router;
}
