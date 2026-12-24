import { Navigate, createBrowserRouter } from 'react-router';
import { FullPageLoader } from '@/components/common/FullPageLoader';
import { GuestOnly, RequireAuth } from '@/features/auth/guards';
import { RouteErrorPage } from '@/pages/RouteErrorPage';
import { LandingPage } from '@/pages/LandingPage';
import { Root } from './Root';

/**
 * The landing page loads first; every other page is split into its own chunk and
 * fetched when someone opens it, so phones download much less up front.
 */
export const router = createBrowserRouter([
  {
    element: <Root />,
    errorElement: <RouteErrorPage />,
    HydrateFallback: FullPageLoader,
    children: [
      { index: true, element: <LandingPage /> },
      {
        path: 'privacy',
        lazy: async () => ({ Component: (await import('@/pages/InfoPages')).PrivacyPage }),
      },
      {
        path: 'india-only',
        lazy: async () => ({ Component: (await import('@/pages/InfoPages')).IndiaOnlyPage }),
      },
      {
        path: 'verify-email',
        lazy: async () => ({
          Component: (await import('@/features/auth/VerifyEmailPage')).VerifyEmailPage,
        }),
      },
      {
        path: 'reset-password',
        lazy: async () => ({
          Component: (await import('@/features/auth/PasswordResetPages')).ResetPasswordPage,
        }),
      },
      {
        path: 'invite/:token',
        lazy: async () => ({
          Component: (await import('@/features/invites/AcceptInvitePage')).AcceptInvitePage,
        }),
      },
      {
        element: <GuestOnly />,
        children: [
          {
            path: 'sign-in',
            lazy: async () => ({
              Component: (await import('@/features/auth/SignInPage')).SignInPage,
            }),
          },
          {
            path: 'sign-up',
            lazy: async () => ({
              Component: (await import('@/features/auth/SignUpPage')).SignUpPage,
            }),
          },
          {
            path: 'forgot-password',
            lazy: async () => ({
              Component: (await import('@/features/auth/PasswordResetPages')).ForgotPasswordPage,
            }),
          },
          {
            path: 'complete-profile',
            lazy: async () => ({
              Component: (await import('@/features/auth/CompleteProfilePage')).CompleteProfilePage,
            }),
          },
        ],
      },
      {
        path: 'app',
        element: <RequireAuth />,
        children: [
          {
            lazy: async () => ({
              Component: (await import('@/components/layout/AppShell')).AppShell,
            }),
            children: [
              { index: true, element: <Navigate to="projects" replace /> },
              {
                path: 'projects',
                lazy: async () => ({
                  Component: (await import('@/features/projects/ProjectsPage')).ProjectsPage,
                }),
              },
              {
                path: 'projects/:projectId',
                lazy: async () => ({
                  Component: (await import('@/features/projects/ProjectLayout')).ProjectLayout,
                }),
                children: [
                  {
                    index: true,
                    lazy: async () => ({
                      Component: (await import('@/features/projects/ProjectOverviewPage'))
                        .ProjectOverviewPage,
                    }),
                  },
                  {
                    path: 'board',
                    lazy: async () => ({
                      Component: (await import('@/features/requests/BoardPage')).BoardPage,
                    }),
                  },
                  {
                    path: 'members',
                    lazy: async () => ({
                      Component: (await import('@/features/projects/ProjectMembersPage'))
                        .ProjectMembersPage,
                    }),
                  },
                  {
                    path: 'map',
                    lazy: async () => ({
                      Component: (await import('@/features/map/MapPage')).MapPage,
                    }),
                  },
                  {
                    path: 'releases',
                    lazy: async () => ({
                      Component: (await import('@/features/releases/ReleaseNotesPage'))
                        .ReleaseNotesPage,
                    }),
                  },
                  {
                    path: 'assistant',
                    lazy: async () => ({
                      Component: (await import('@/features/assistant/AssistantPage')).AssistantPage,
                    }),
                  },
                  {
                    path: 'code',
                    lazy: async () => ({
                      Component: (await import('@/features/code/CodePage')).CodePage,
                    }),
                  },
                  {
                    path: 'feedback',
                    lazy: async () => ({
                      Component: (await import('@/features/feedback/FeedbackPage')).FeedbackPage,
                    }),
                  },
                  {
                    path: 'feedback/:feedbackId',
                    lazy: async () => ({
                      Component: (await import('@/features/feedback/FeedbackReviewPage'))
                        .FeedbackReviewPage,
                    }),
                  },
                  {
                    path: 'history',
                    lazy: async () => ({
                      Component: (await import('@/features/requests/HistoryPage')).HistoryPage,
                    }),
                  },
                ],
              },
              {
                path: 'workspaces/:workspaceId',
                lazy: async () => ({
                  Component: (await import('@/features/workspaces/WorkspaceSettingsPage'))
                    .WorkspaceSettingsPage,
                }),
              },
              {
                path: 'account',
                lazy: async () => ({
                  Component: (await import('@/features/account/AccountPage')).AccountPage,
                }),
              },
              {
                path: 'github/callback',
                lazy: async () => ({
                  Component: (await import('@/features/code/GithubCallbackPage'))
                    .GithubCallbackPage,
                }),
              },
            ],
          },
        ],
      },
      {
        path: '*',
        lazy: async () => ({ Component: (await import('@/pages/InfoPages')).NotFoundPage }),
      },
    ],
  },
]);
