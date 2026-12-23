import type { NotificationList } from '@teevrakarya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export const notificationKeys = { all: ['notifications'] as const };

export function useNotifications(enabled = true) {
  return useQuery({
    queryKey: notificationKeys.all,
    queryFn: () => api<NotificationList>('/notifications?limit=30'),
    enabled,
  });
}

export function useMarkNotificationsRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { ids?: string[]; all?: boolean }) =>
      api('/notifications/read', { method: 'POST', body: input }),
    onMutate: async (input) => {
      await queryClient.cancelQueries({ queryKey: notificationKeys.all });
      const previous = queryClient.getQueryData<NotificationList>(notificationKeys.all);
      if (previous) {
        const now = new Date().toISOString();
        const ids = new Set(input.ids ?? []);
        const notifications = previous.notifications.map((item) =>
          !item.readAt && (input.all || ids.has(item.id)) ? { ...item, readAt: now } : item,
        );
        queryClient.setQueryData<NotificationList>(notificationKeys.all, {
          notifications,
          unreadCount: notifications.filter((item) => !item.readAt).length,
        });
      }
      return { previous };
    },
    onError: (_error, _input, context) => {
      if (context?.previous) queryClient.setQueryData(notificationKeys.all, context.previous);
    },
    onSettled: () => queryClient.invalidateQueries({ queryKey: notificationKeys.all }),
  });
}
