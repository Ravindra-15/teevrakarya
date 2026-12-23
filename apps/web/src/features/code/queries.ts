import type {
  AvailableRepoDto,
  CodeSuggestionDto,
  CommitDto,
  ConnectRepositoryInput,
  GithubCallbackInput,
  GithubSetupDto,
  ManualCodeLinkInput,
  RepositoryDto,
  RequestCodeDto,
  UpdateRepositoryInput,
} from '@teevrakarya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { projectKeys } from '@/features/projects/queries';
import { requestKeys } from '@/features/requests/queries';
import { api } from '@/lib/api';

export const codeKeys = {
  all: (projectId: string) => ['projects', projectId, 'code'] as const,
  setup: (projectId: string) => ['projects', projectId, 'code', 'setup'] as const,
  available: (projectId: string) => ['projects', projectId, 'code', 'available'] as const,
  repos: (projectId: string) => ['projects', projectId, 'code', 'repos'] as const,
  commits: (projectId: string) => ['projects', projectId, 'code', 'commits'] as const,
  suggestions: (projectId: string) => ['projects', projectId, 'code', 'suggestions'] as const,
  request: (projectId: string, key: string) =>
    ['projects', projectId, 'code', 'request', key] as const,
};

const base = (projectId: string) => `/projects/${projectId}`;

export function useGithubSetup(projectId: string, enabled = true) {
  return useQuery({
    queryKey: codeKeys.setup(projectId),
    queryFn: () => api<GithubSetupDto>(`${base(projectId)}/github`),
    enabled,
  });
}

export function useRepositories(projectId: string, enabled = true) {
  return useQuery({
    queryKey: codeKeys.repos(projectId),
    queryFn: () =>
      api<{ repositories: RepositoryDto[] }>(`${base(projectId)}/repositories`).then(
        (res) => res.repositories,
      ),
    enabled,
    // While a repository is importing, check back now and then (live events also refresh it).
    refetchInterval: (query) =>
      query.state.data?.some(
        (repo) => repo.importStatus === 'pending' || repo.importStatus === 'running',
      )
        ? 4_000
        : false,
  });
}

export function useAvailableRepos(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: codeKeys.available(projectId),
    queryFn: () =>
      api<{ repositories: AvailableRepoDto[] }>(`${base(projectId)}/github/repositories`).then(
        (res) => res.repositories,
      ),
    enabled,
    staleTime: 30_000,
  });
}

export function useRecentCommits(projectId: string, enabled = true) {
  return useQuery({
    queryKey: codeKeys.commits(projectId),
    queryFn: () =>
      api<{ commits: CommitDto[] }>(`${base(projectId)}/commits?limit=30`).then(
        (res) => res.commits,
      ),
    enabled,
  });
}

export function useStartInstall(projectId: string) {
  return useMutation({
    mutationFn: () => api<{ url: string }>(`${base(projectId)}/github/install`, { method: 'POST' }),
  });
}

export function useCompleteInstall() {
  return useMutation({
    mutationFn: (input: GithubCallbackInput) =>
      api<{ projectId: string }>('/github/callback', { method: 'POST', body: input }),
  });
}

function useRepoMutation<TInput, TResult>(
  projectId: string,
  run: (input: TInput) => Promise<TResult>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: codeKeys.all(projectId) });
    },
  });
}

export function useConnectRepo(projectId: string) {
  return useRepoMutation(projectId, (input: ConnectRepositoryInput) =>
    api<{ repository: RepositoryDto }>(`${base(projectId)}/repositories`, {
      method: 'POST',
      body: input,
    }).then((res) => res.repository),
  );
}

export function useUpdateRepo(projectId: string) {
  return useRepoMutation(
    projectId,
    ({ repositoryId, input }: { repositoryId: string; input: UpdateRepositoryInput }) =>
      api<{ repository: RepositoryDto }>(`${base(projectId)}/repositories/${repositoryId}`, {
        method: 'PATCH',
        body: input,
      }).then((res) => res.repository),
  );
}

export function useSyncRepo(projectId: string) {
  return useRepoMutation(projectId, (repositoryId: string) =>
    api<{ queued: boolean }>(`${base(projectId)}/repositories/${repositoryId}/sync`, {
      method: 'POST',
    }),
  );
}

export function useDisconnectRepo(projectId: string) {
  return useRepoMutation(projectId, (repositoryId: string) =>
    api<{ repository: RepositoryDto }>(`${base(projectId)}/repositories/${repositoryId}`, {
      method: 'DELETE',
    }),
  );
}

export function useRequestCode(projectId: string, key: string) {
  return useQuery({
    queryKey: codeKeys.request(projectId, key),
    queryFn: () => api<RequestCodeDto>(`${base(projectId)}/requests/${key}/code`),
  });
}

/** Code changes come back as the request's new code view; the board refreshes its badges. */
function useRequestCodeMutation<TInput>(
  projectId: string,
  key: string,
  run: (input: TInput) => Promise<RequestCodeDto>,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: run,
    onSuccess: (code) => {
      queryClient.setQueryData(codeKeys.request(projectId, key), code);
      void queryClient.invalidateQueries({ queryKey: requestKeys.list(projectId) });
      void queryClient.invalidateQueries({ queryKey: requestKeys.detail(projectId, key) });
    },
  });
}

export function useLinkCode(projectId: string, key: string) {
  return useRequestCodeMutation(projectId, key, (input: ManualCodeLinkInput) =>
    api<RequestCodeDto>(`${base(projectId)}/requests/${key}/code`, { method: 'POST', body: input }),
  );
}

export function useUnlinkCode(projectId: string, key: string) {
  return useRequestCodeMutation(projectId, key, (linkId: string) =>
    api<RequestCodeDto>(`${base(projectId)}/requests/${key}/code/${linkId}`, {
      method: 'DELETE',
    }),
  );
}

export function useSetRepoNeed(projectId: string, key: string) {
  return useRequestCodeMutation(
    projectId,
    key,
    ({ repositoryId, needed }: { repositoryId: string; needed: boolean }) =>
      api<RequestCodeDto>(`${base(projectId)}/requests/${key}/repositories/${repositoryId}`, {
        method: 'PUT',
        body: { needed },
      }),
  );
}

export function useSetMemberRepos(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ userId, repoIds }: { userId: string; repoIds: string[] }) =>
      api<{ repoIds: string[] }>(`${base(projectId)}/members/${userId}/repositories`, {
        method: 'PATCH',
        body: { repoIds },
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: projectKeys.members(projectId) });
    },
  });
}

export function useSuggestions(projectId: string, enabled = true) {
  return useQuery({
    queryKey: codeKeys.suggestions(projectId),
    queryFn: () =>
      api<{ suggestions: CodeSuggestionDto[] }>(`${base(projectId)}/suggestions`).then(
        (res) => res.suggestions,
      ),
    enabled,
  });
}

/** Confirm (link) or reject an AI suggestion; the request's code view comes back. */
export function useDecideSuggestion(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      requestKey,
      linkId,
      accept,
    }: {
      requestKey: string;
      linkId: string;
      accept: boolean;
    }) =>
      api<RequestCodeDto>(`${base(projectId)}/requests/${requestKey}/suggestions/${linkId}`, {
        method: 'POST',
        body: { accept },
      }),
    onSuccess: (code, { requestKey }) => {
      queryClient.setQueryData(codeKeys.request(projectId, requestKey), code);
      void queryClient.invalidateQueries({ queryKey: codeKeys.suggestions(projectId) });
      void queryClient.invalidateQueries({ queryKey: requestKeys.list(projectId) });
      void queryClient.invalidateQueries({ queryKey: requestKeys.detail(projectId, requestKey) });
    },
  });
}
