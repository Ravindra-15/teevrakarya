import type {
  ArchiveRequestInput,
  CommentDto,
  CreateCommentInput,
  CreateRequestInput,
  HistoryPage,
  MeetingDto,
  MeetingInput,
  MoveRequestInput,
  RequestDto,
  UpdateRequestInput,
} from '@teevrakarya/shared';
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
} from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, api } from '@/lib/api';

export const requestKeys = {
  all: (projectId: string) => ['projects', projectId, 'requests'] as const,
  list: (projectId: string) => ['projects', projectId, 'requests', 'list'] as const,
  archived: (projectId: string) => ['projects', projectId, 'requests', 'archived'] as const,
  detail: (projectId: string, key: string) =>
    ['projects', projectId, 'requests', 'detail', key] as const,
  comments: (projectId: string, key: string) =>
    ['projects', projectId, 'requests', 'comments', key] as const,
  meetings: (projectId: string) => ['projects', projectId, 'meetings'] as const,
  history: (projectId: string) => ['projects', projectId, 'history'] as const,
};

const base = (projectId: string) => `/projects/${projectId}`;

/** Puts the server's latest copy of a request into every cache that shows it. */
export function storeRequest(
  queryClient: QueryClient,
  projectId: string,
  request: RequestDto,
): void {
  queryClient.setQueryData<RequestDto[]>(requestKeys.list(projectId), (list) => {
    if (!list) return list;
    const exists = list.some((item) => item.id === request.id);
    if (request.archivedAt) return list.filter((item) => item.id !== request.id);
    return exists
      ? list.map((item) => (item.id === request.id ? request : item))
      : [request, ...list];
  });
  queryClient.setQueryData(requestKeys.detail(projectId, request.key), request);
}

/** A stale save means someone else changed the card: show the latest version. */
function handleConflict(queryClient: QueryClient, projectId: string, error: unknown): boolean {
  if (error instanceof ApiError && error.code === 'VERSION_CONFLICT') {
    toast.info('Someone else changed this request. We loaded the latest version.');
    void queryClient.invalidateQueries({ queryKey: requestKeys.all(projectId) });
    return true;
  }
  return false;
}

export function useRequests(projectId: string) {
  return useQuery({
    queryKey: requestKeys.list(projectId),
    queryFn: () =>
      api<{ requests: RequestDto[] }>(`${base(projectId)}/requests`).then((res) => res.requests),
  });
}

export function useArchivedRequests(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: requestKeys.archived(projectId),
    queryFn: () =>
      api<{ requests: RequestDto[] }>(`${base(projectId)}/requests?archived=true`).then(
        (res) => res.requests,
      ),
    enabled,
  });
}

export function useRequestDetail(projectId: string, key: string | null) {
  const queryClient = useQueryClient();
  return useQuery({
    queryKey: requestKeys.detail(projectId, key ?? ''),
    queryFn: () =>
      api<{ request: RequestDto }>(`${base(projectId)}/requests/${key}`).then((res) => res.request),
    enabled: Boolean(key),
    placeholderData: () =>
      queryClient
        .getQueryData<RequestDto[]>(requestKeys.list(projectId))
        ?.find((item) => item.key === key),
  });
}

export function useCreateRequest(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateRequestInput) =>
      api<{ request: RequestDto }>(`${base(projectId)}/requests`, { method: 'POST', body }).then(
        (res) => res.request,
      ),
    onSuccess: (request) => {
      storeRequest(queryClient, projectId, request);
      void queryClient.invalidateQueries({ queryKey: requestKeys.meetings(projectId) });
    },
  });
}

export function useUpdateRequest(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ key, ...body }: UpdateRequestInput & { key: string }) =>
      api<{ request: RequestDto }>(`${base(projectId)}/requests/${key}`, {
        method: 'PATCH',
        body,
      }).then((res) => res.request),
    onSuccess: (request) => {
      storeRequest(queryClient, projectId, request);
      void queryClient.invalidateQueries({ queryKey: requestKeys.meetings(projectId) });
    },
    onError: (error) => {
      if (!handleConflict(queryClient, projectId, error)) toast.error(error.message);
    },
  });
}

/** Moves feel instant: the board updates first and rolls back if the server says no. */
export function useMoveRequest(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    /** Returns the comment posted with a reopen reason or acceptance note, if any. */
    mutationFn: ({ key, ...body }: MoveRequestInput & { key: string }) =>
      api<{ request: RequestDto; commentId: string | null }>(
        `${base(projectId)}/requests/${key}/move`,
        { method: 'POST', body },
      ),
    onMutate: async (variables) => {
      await queryClient.cancelQueries({ queryKey: requestKeys.list(projectId) });
      const previous = queryClient.getQueryData<RequestDto[]>(requestKeys.list(projectId));
      queryClient.setQueryData<RequestDto[]>(requestKeys.list(projectId), (list) =>
        list?.map((item) =>
          item.key === variables.key
            ? { ...item, status: variables.status, rank: variables.rank ?? item.rank }
            : item,
        ),
      );
      return { previous };
    },
    onError: (error, _variables, context) => {
      if (context?.previous)
        queryClient.setQueryData(requestKeys.list(projectId), context.previous);
      if (!handleConflict(queryClient, projectId, error)) toast.error(error.message);
    },
    onSuccess: ({ request }) => {
      storeRequest(queryClient, projectId, request);
      void queryClient.invalidateQueries({
        queryKey: requestKeys.comments(projectId, request.key),
      });
      void queryClient.invalidateQueries({ queryKey: requestKeys.history(projectId) });
      void queryClient.invalidateQueries({ queryKey: ['projects', projectId, 'progress'] });
    },
  });
}

export function useConfirmRequest(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ key, version }: { key: string; version: number }) =>
      api<{ request: RequestDto }>(`${base(projectId)}/requests/${key}/confirm`, {
        method: 'POST',
        body: { version },
      }).then((res) => res.request),
    onSuccess: (request) => storeRequest(queryClient, projectId, request),
    onError: (error) => {
      if (!handleConflict(queryClient, projectId, error)) toast.error(error.message);
    },
  });
}

export function useArchiveRequest(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ key, ...body }: ArchiveRequestInput & { key: string }) =>
      api<{ request: RequestDto }>(`${base(projectId)}/requests/${key}/archive`, {
        method: 'POST',
        body,
      }).then((res) => res.request),
    onSuccess: (request) => {
      storeRequest(queryClient, projectId, request);
      void queryClient.invalidateQueries({ queryKey: requestKeys.archived(projectId) });
      if (!request.archivedAt)
        void queryClient.invalidateQueries({ queryKey: requestKeys.list(projectId) });
    },
    onError: (error) => {
      if (!handleConflict(queryClient, projectId, error)) toast.error(error.message);
    },
  });
}

export function useComments(projectId: string, key: string) {
  return useQuery({
    queryKey: requestKeys.comments(projectId, key),
    queryFn: () =>
      api<{ comments: CommentDto[] }>(`${base(projectId)}/requests/${key}/comments`).then(
        (res) => res.comments,
      ),
  });
}

function useRefreshComments(projectId: string, key: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: requestKeys.comments(projectId, key) }),
      queryClient.invalidateQueries({ queryKey: requestKeys.list(projectId) }),
      queryClient.invalidateQueries({ queryKey: requestKeys.detail(projectId, key) }),
    ]);
}

export function useAddComment(projectId: string, key: string) {
  const refresh = useRefreshComments(projectId, key);
  return useMutation({
    mutationFn: (body: CreateCommentInput) =>
      api<{ comment: CommentDto }>(`${base(projectId)}/requests/${key}/comments`, {
        method: 'POST',
        body,
      }),
    onSuccess: refresh,
  });
}

/** Screenshots for your own comment (sent as multipart form data). */
export function useAttachScreenshots(projectId: string, key: string) {
  const refresh = useRefreshComments(projectId, key);
  return useMutation({
    mutationFn: ({ commentId, files }: { commentId: string; files: File[] }) => {
      const form = new FormData();
      for (const file of files) form.append('files', file, file.name);
      return api<{ comment: CommentDto }>(
        `${base(projectId)}/requests/${key}/comments/${commentId}/attachments`,
        { method: 'POST', body: form },
      );
    },
    onSuccess: refresh,
  });
}

/** Project managers: show a screenshot that was held back by mistake. */
export function useReleaseAttachment(projectId: string, key: string) {
  const refresh = useRefreshComments(projectId, key);
  return useMutation({
    mutationFn: ({ commentId, uploadId }: { commentId: string; uploadId: string }) =>
      api(
        `${base(projectId)}/requests/${key}/comments/${commentId}/attachments/${uploadId}/release`,
        { method: 'POST' },
      ),
    onSuccess: refresh,
  });
}

export function useEditComment(projectId: string, key: string) {
  const refresh = useRefreshComments(projectId, key);
  return useMutation({
    mutationFn: ({ commentId, body }: { commentId: string; body: string }) =>
      api(`${base(projectId)}/requests/${key}/comments/${commentId}`, {
        method: 'PATCH',
        body: { body },
      }),
    onSuccess: refresh,
  });
}

export function useDeleteComment(projectId: string, key: string) {
  const refresh = useRefreshComments(projectId, key);
  return useMutation({
    mutationFn: (commentId: string) =>
      api(`${base(projectId)}/requests/${key}/comments/${commentId}`, { method: 'DELETE' }),
    onSuccess: refresh,
  });
}

export function useMeetings(projectId: string) {
  return useQuery({
    queryKey: requestKeys.meetings(projectId),
    queryFn: () =>
      api<{ meetings: MeetingDto[] }>(`${base(projectId)}/meetings`).then((res) => res.meetings),
  });
}

export function useSaveMeeting(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ meetingId, ...body }: MeetingInput & { meetingId?: string }) =>
      api<{ meeting: MeetingDto }>(
        meetingId ? `${base(projectId)}/meetings/${meetingId}` : `${base(projectId)}/meetings`,
        { method: meetingId ? 'PATCH' : 'POST', body },
      ).then((res) => res.meeting),
    onSuccess: () =>
      Promise.all([
        queryClient.invalidateQueries({ queryKey: requestKeys.meetings(projectId) }),
        queryClient.invalidateQueries({ queryKey: requestKeys.list(projectId) }),
      ]),
  });
}

export function useHistory(projectId: string, enabled: boolean) {
  return useInfiniteQuery({
    queryKey: requestKeys.history(projectId),
    queryFn: ({ pageParam }) =>
      api<HistoryPage>(
        `${base(projectId)}/history${pageParam ? `?before=${encodeURIComponent(pageParam)}` : ''}`,
      ),
    initialPageParam: null as string | null,
    getNextPageParam: (page) => page.nextBefore,
    enabled,
  });
}
