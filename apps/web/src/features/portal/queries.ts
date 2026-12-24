import type {
  CreateReleaseNoteInput,
  FeatureMapDto,
  ProjectProgressDto,
  ReleaseNoteDto,
  UpdateReleaseNoteInput,
} from '@teevrakarya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export const portalKeys = {
  progress: (projectId: string) => ['projects', projectId, 'progress'] as const,
  map: (projectId: string) => ['projects', projectId, 'map'] as const,
  releases: (projectId: string) => ['projects', projectId, 'release-notes'] as const,
};

const base = (projectId: string) => `/projects/${projectId}`;

export function useProgress(projectId: string) {
  return useQuery({
    queryKey: portalKeys.progress(projectId),
    queryFn: () =>
      api<{ progress: ProjectProgressDto }>(`${base(projectId)}/progress`).then(
        (res) => res.progress,
      ),
  });
}

export function useFeatureMap(projectId: string) {
  return useQuery({
    queryKey: portalKeys.map(projectId),
    queryFn: () => api<{ map: FeatureMapDto }>(`${base(projectId)}/map`).then((res) => res.map),
  });
}

export function useReleaseNotes(projectId: string) {
  return useQuery({
    queryKey: portalKeys.releases(projectId),
    queryFn: () =>
      api<{ releaseNotes: ReleaseNoteDto[] }>(`${base(projectId)}/release-notes`).then(
        (res) => res.releaseNotes,
      ),
    // A draft being polished by AI changes in the background.
    refetchInterval: (query) => (query.state.data?.some((note) => note.polishing) ? 2_500 : false),
  });
}

function useStoreNote(projectId: string) {
  const queryClient = useQueryClient();
  return (note: ReleaseNoteDto) => {
    queryClient.setQueryData<ReleaseNoteDto[]>(portalKeys.releases(projectId), (list) =>
      list ? list.map((item) => (item.id === note.id ? note : item)) : list,
    );
    void queryClient.invalidateQueries({ queryKey: portalKeys.releases(projectId) });
    void queryClient.invalidateQueries({ queryKey: portalKeys.progress(projectId) });
  };
}

export function useCreateReleaseNote(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateReleaseNoteInput) =>
      api<{ releaseNote: ReleaseNoteDto }>(`${base(projectId)}/release-notes`, {
        method: 'POST',
        body,
      }).then((res) => res.releaseNote),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: portalKeys.releases(projectId) }),
  });
}

export function useUpdateReleaseNote(projectId: string) {
  const store = useStoreNote(projectId);
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateReleaseNoteInput & { id: string }) =>
      api<{ releaseNote: ReleaseNoteDto }>(`${base(projectId)}/release-notes/${id}`, {
        method: 'PATCH',
        body,
      }).then((res) => res.releaseNote),
    onSuccess: store,
  });
}

export function useReleaseAction(projectId: string, action: 'polish' | 'publish') {
  const store = useStoreNote(projectId);
  return useMutation({
    mutationFn: ({ id, version }: { id: string; version: number }) =>
      api<{ releaseNote: ReleaseNoteDto }>(`${base(projectId)}/release-notes/${id}/${action}`, {
        method: 'POST',
        body: { version },
      }).then((res) => res.releaseNote),
    onSuccess: store,
  });
}

export function useDeleteReleaseNote(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api(`${base(projectId)}/release-notes/${id}`, { method: 'DELETE' }),
    onSuccess: () =>
      void queryClient.invalidateQueries({ queryKey: portalKeys.releases(projectId) }),
  });
}
