import type { AssistantAnswerDto, ReportKind } from '@teevrakarya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export const assistantKeys = {
  answers: (projectId: string) => ['projects', projectId, 'assistant', 'answers'] as const,
};

const base = (projectId: string) => `/projects/${projectId}/assistant`;
const working = (answer: AssistantAnswerDto) =>
  answer.status === 'queued' || answer.status === 'thinking';

/** Your own answers in this project. A live event says when one is ready; polling is the backup. */
export function useAnswers(projectId: string) {
  return useQuery({
    queryKey: assistantKeys.answers(projectId),
    queryFn: () =>
      api<{ answers: AssistantAnswerDto[] }>(`${base(projectId)}/answers`).then(
        (res) => res.answers,
      ),
    refetchInterval: (query) => (query.state.data?.some(working) ? 2_500 : false),
  });
}

function useAnswerMutation<TInput>(
  projectId: string,
  run: (input: TInput) => Promise<AssistantAnswerDto>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (answer) => {
      queryClient.setQueryData<AssistantAnswerDto[]>(assistantKeys.answers(projectId), (list) => [
        answer,
        ...(list ?? []).filter((item) => item.id !== answer.id),
      ]);
    },
  });
}

export function useAsk(projectId: string) {
  return useAnswerMutation(projectId, (question: string) =>
    api<{ answer: AssistantAnswerDto }>(`${base(projectId)}/questions`, {
      method: 'POST',
      body: { question },
    }).then((res) => res.answer),
  );
}

export function useReport(projectId: string) {
  return useAnswerMutation(projectId, (kind: ReportKind) =>
    api<{ answer: AssistantAnswerDto }>(`${base(projectId)}/reports`, {
      method: 'POST',
      body: { kind },
    }).then((res) => res.answer),
  );
}

export function useClearAnswers(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api<{ deleted: number }>(`${base(projectId)}/answers`, { method: 'DELETE' }),
    onSuccess: () => {
      queryClient.setQueryData(assistantKeys.answers(projectId), []);
    },
  });
}
