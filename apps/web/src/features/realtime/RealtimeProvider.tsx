import type {
  AnswerEvent,
  FeedbackEvent,
  NotificationEvent,
  ProjectEvent,
  RequestEvent,
} from '@teevrakarya/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, type ReactNode } from 'react';
import { toast } from 'sonner';
import { useAuth } from '@/features/auth/use-auth';
import { assistantKeys } from '@/features/assistant/queries';
import { portalKeys } from '@/features/portal/queries';
import { codeKeys } from '@/features/code/queries';
import { feedbackKeys } from '@/features/feedback/queries';
import { notificationKeys } from '@/features/notifications/queries';
import { projectKeys } from '@/features/projects/queries';
import { requestKeys } from '@/features/requests/queries';
import { workspaceKeys } from '@/features/workspaces/queries';

/**
 * Keeps every screen current. Live events only say what changed; the matching queries re-fetch
 * through the API, which returns exactly what this person's role may see. The Socket.io client
 * is loaded only after sign-in, so the public pages stay light.
 */
export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { status } = useAuth();
  const queryClient = useQueryClient();

  useEffect(() => {
    let cancelled = false;
    let cleanup: (() => void) | undefined;

    void import('@/lib/realtime').then(({ connectRealtime, disconnectRealtime, getSocket }) => {
      if (cancelled) return;
      if (status !== 'authenticated') {
        disconnectRealtime();
        return;
      }
      const socket = getSocket();
      const invalidate = (queryKey: readonly unknown[]) =>
        void queryClient.invalidateQueries({ queryKey });

      const onRequest = ({ projectId, key }: RequestEvent) => {
        invalidate(portalKeys.progress(projectId));
        invalidate(portalKeys.map(projectId));
        invalidate(requestKeys.list(projectId));
        invalidate(requestKeys.detail(projectId, key));
        invalidate(codeKeys.request(projectId, key));
        invalidate(requestKeys.history(projectId));
        invalidate(requestKeys.meetings(projectId));
      };
      const onComment = ({ projectId, key }: RequestEvent) => {
        invalidate(requestKeys.comments(projectId, key));
        invalidate(requestKeys.detail(projectId, key));
        invalidate(requestKeys.list(projectId));
      };
      const onMeeting = ({ projectId }: ProjectEvent) =>
        invalidate(requestKeys.meetings(projectId));
      const onRepos = ({ projectId }: ProjectEvent) => {
        invalidate(codeKeys.setup(projectId));
        invalidate(codeKeys.repos(projectId));
        invalidate(codeKeys.commits(projectId));
        invalidate(codeKeys.available(projectId));
        invalidate(codeKeys.suggestions(projectId));
        invalidate(portalKeys.map(projectId));
      };
      const onRelease = ({ projectId }: ProjectEvent) => {
        invalidate(portalKeys.releases(projectId));
        invalidate(portalKeys.progress(projectId));
      };
      const onAnswer = ({ projectId }: AnswerEvent) => invalidate(assistantKeys.answers(projectId));
      const onFeedback = ({ projectId, feedbackId }: FeedbackEvent) => {
        invalidate(feedbackKeys.list(projectId));
        invalidate(feedbackKeys.detail(projectId, feedbackId));
      };
      const onMembers = ({ projectId }: ProjectEvent) => {
        invalidate(projectKeys.members(projectId));
        invalidate(projectKeys.invites(projectId));
      };
      const onProject = ({ projectId }: ProjectEvent) => {
        invalidate(projectKeys.detail(projectId));
        invalidate(projectKeys.all);
      };
      const onAccess = ({ projectId }: ProjectEvent) => {
        invalidate(projectKeys.detail(projectId));
        invalidate(projectKeys.all);
        invalidate(workspaceKeys.all);
        invalidate(requestKeys.all(projectId));
        invalidate(feedbackKeys.all(projectId));
        invalidate(codeKeys.all(projectId));
      };
      const onNotification = ({ title }: NotificationEvent) => {
        invalidate(notificationKeys.all);
        toast(title);
      };
      // After a reconnect, refresh what is on screen: events may have been missed.
      const onReconnect = () => void queryClient.invalidateQueries();

      socket.on('request.changed', onRequest);
      socket.on('comment.changed', onComment);
      socket.on('meeting.changed', onMeeting);
      socket.on('feedback.changed', onFeedback);
      socket.on('repos.changed', onRepos);
      socket.on('assistant.answered', onAnswer);
      socket.on('release.changed', onRelease);
      socket.on('members.changed', onMembers);
      socket.on('project.changed', onProject);
      socket.on('access.revoked', onAccess);
      socket.on('access.changed', onAccess);
      socket.on('notification.created', onNotification);
      socket.io.on('reconnect', onReconnect);
      connectRealtime();

      cleanup = () => {
        socket.off('request.changed', onRequest);
        socket.off('comment.changed', onComment);
        socket.off('meeting.changed', onMeeting);
        socket.off('feedback.changed', onFeedback);
        socket.off('repos.changed', onRepos);
        socket.off('assistant.answered', onAnswer);
        socket.off('release.changed', onRelease);
        socket.off('members.changed', onMembers);
        socket.off('project.changed', onProject);
        socket.off('access.revoked', onAccess);
        socket.off('access.changed', onAccess);
        socket.off('notification.created', onNotification);
        socket.io.off('reconnect', onReconnect);
      };
    });

    return () => {
      cancelled = true;
      cleanup?.();
    };
  }, [status, queryClient]);

  return children;
}
