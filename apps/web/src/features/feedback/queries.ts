import type {
  CreateFromDraftInput,
  FeedbackDto,
  FeedbackStatus,
  FeedbackSummaryDto,
  RequestDto,
} from '@teevrakarya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { requestKeys, storeRequest } from '@/features/requests/queries';
import { api } from '@/lib/api';

export const feedbackKeys = {
  all: (projectId: string) => ['projects', projectId, 'feedback'] as const,
  list: (projectId: string) => ['projects', projectId, 'feedback', 'list'] as const,
  detail: (projectId: string, id: string) =>
    ['projects', projectId, 'feedback', 'detail', id] as const,
};

const base = (projectId: string) => `/projects/${projectId}/feedback`;

const isWorking = (status: FeedbackStatus) => status === 'queued' || status === 'processing';

/** Live events update these; polling while a batch is being read is the safety net. */
export function useFeedbackList(projectId: string, enabled = true) {
  return useQuery({
    queryKey: feedbackKeys.list(projectId),
    queryFn: () =>
      api<{ feedback: FeedbackSummaryDto[] }>(base(projectId)).then((res) => res.feedback),
    enabled,
    refetchInterval: (query) =>
      query.state.data?.some((item) => isWorking(item.status)) ? 5_000 : false,
  });
}

export function useFeedback(projectId: string, feedbackId: string) {
  return useQuery({
    queryKey: feedbackKeys.detail(projectId, feedbackId),
    queryFn: () =>
      api<{ feedback: FeedbackDto }>(`${base(projectId)}/${feedbackId}`).then(
        (res) => res.feedback,
      ),
    refetchInterval: (query) =>
      query.state.data && isWorking(query.state.data.status) ? 2_500 : false,
    retry: (count, error) =>
      count < 2 && !(error instanceof Error && 'status' in error && error.status === 404),
  });
}

export interface SubmitFeedbackValues {
  notes: string;
  meetingId: string;
  files: File[];
}

export function useSubmitFeedback(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (values: SubmitFeedbackValues) => {
      const form = new FormData();
      form.set('notes', values.notes);
      if (values.meetingId) form.set('meetingId', values.meetingId);
      for (const file of values.files) form.append('files', file, file.name);
      return api<{ feedback: FeedbackDto }>(base(projectId), { method: 'POST', body: form }).then(
        (res) => res.feedback,
      );
    },
    onSuccess: (feedback) => {
      queryClient.setQueryData(feedbackKeys.detail(projectId, feedback.id), feedback);
      void queryClient.invalidateQueries({ queryKey: feedbackKeys.list(projectId) });
    },
  });
}

/** Changes to one batch come back as the new batch: store it and refresh the list. */
function useFeedbackMutation<TInput>(
  projectId: string,
  feedbackId: string,
  run: (input: TInput) => Promise<FeedbackDto>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (feedback) => {
      queryClient.setQueryData(feedbackKeys.detail(projectId, feedbackId), feedback);
      void queryClient.invalidateQueries({ queryKey: feedbackKeys.list(projectId) });
    },
  });
}

export function useCreateFromDraft(projectId: string, feedbackId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ draftId, input }: { draftId: string; input: CreateFromDraftInput }) =>
      api<{ request: RequestDto; feedback: FeedbackDto }>(
        `${base(projectId)}/${feedbackId}/drafts/${draftId}/create`,
        { method: 'POST', body: input },
      ),
    onSuccess: ({ request, feedback }) => {
      queryClient.setQueryData(feedbackKeys.detail(projectId, feedbackId), feedback);
      storeRequest(queryClient, projectId, request);
      void queryClient.invalidateQueries({ queryKey: feedbackKeys.list(projectId) });
      void queryClient.invalidateQueries({ queryKey: requestKeys.meetings(projectId) });
    },
  });
}

export function useSetDraftDiscarded(projectId: string, feedbackId: string) {
  return useFeedbackMutation(
    projectId,
    feedbackId,
    ({ draftId, discarded }: { draftId: string; discarded: boolean }) =>
      api<{ feedback: FeedbackDto }>(
        `${base(projectId)}/${feedbackId}/drafts/${draftId}/${discarded ? 'discard' : 'restore'}`,
        { method: 'POST' },
      ).then((res) => res.feedback),
  );
}

export function useDeleteUpload(projectId: string, feedbackId: string) {
  return useFeedbackMutation(projectId, feedbackId, (uploadId: string) =>
    api<{ feedback: FeedbackDto }>(`${base(projectId)}/${feedbackId}/uploads/${uploadId}`, {
      method: 'DELETE',
    }).then((res) => res.feedback),
  );
}

export function useReleaseUpload(projectId: string, feedbackId: string) {
  return useFeedbackMutation(projectId, feedbackId, (uploadId: string) =>
    api<{ feedback: FeedbackDto }>(`${base(projectId)}/${feedbackId}/uploads/${uploadId}/release`, {
      method: 'POST',
    }).then((res) => res.feedback),
  );
}

export function useDeleteFeedback(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (feedbackId: string) =>
      api<void>(`${base(projectId)}/${feedbackId}`, { method: 'DELETE' }),
    onSuccess: (_result, feedbackId) => {
      queryClient.removeQueries({ queryKey: feedbackKeys.detail(projectId, feedbackId) });
      void queryClient.invalidateQueries({ queryKey: feedbackKeys.list(projectId) });
    },
  });
}
