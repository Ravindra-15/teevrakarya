import type {
  CreateWorkspaceInput,
  WorkspaceMemberDto,
  WorkspaceSummaryDto,
} from '@teevrakarya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { projectKeys } from '../projects/queries';

export const workspaceKeys = {
  all: ['workspaces'] as const,
  detail: (id: string) => ['workspaces', id] as const,
  members: (id: string) => ['workspaces', id, 'members'] as const,
};

export function useWorkspaces() {
  return useQuery({
    queryKey: workspaceKeys.all,
    queryFn: () =>
      api<{ workspaces: WorkspaceSummaryDto[] }>('/workspaces').then((res) => res.workspaces),
  });
}

export function useWorkspace(workspaceId: string) {
  return useQuery({
    queryKey: workspaceKeys.detail(workspaceId),
    queryFn: () =>
      api<{ workspace: WorkspaceSummaryDto }>(`/workspaces/${workspaceId}`).then(
        (res) => res.workspace,
      ),
  });
}

export function useWorkspaceMembers(workspaceId: string) {
  return useQuery({
    queryKey: workspaceKeys.members(workspaceId),
    queryFn: () =>
      api<{ members: WorkspaceMemberDto[] }>(`/workspaces/${workspaceId}/members`).then(
        (res) => res.members,
      ),
  });
}

/** Any workspace change can alter which projects you see, so refresh both lists. */
function useRefreshWorkspace(workspaceId?: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({
        queryKey: workspaceId ? workspaceKeys.detail(workspaceId) : workspaceKeys.all,
      }),
      queryClient.invalidateQueries({ queryKey: workspaceKeys.all }),
      queryClient.invalidateQueries({ queryKey: projectKeys.all }),
    ]);
}

export function useCreateWorkspace() {
  const refresh = useRefreshWorkspace();
  return useMutation({
    mutationFn: (body: CreateWorkspaceInput) =>
      api<{ workspace: WorkspaceSummaryDto }>('/workspaces', { method: 'POST', body }).then(
        (res) => res.workspace,
      ),
    onSuccess: refresh,
  });
}

export function useRenameWorkspace(workspaceId: string) {
  const refresh = useRefreshWorkspace(workspaceId);
  return useMutation({
    mutationFn: (name: string) =>
      api(`/workspaces/${workspaceId}`, { method: 'PATCH', body: { name } }),
    onSuccess: refresh,
  });
}

export function useChangeWorkspaceRole(workspaceId: string) {
  const refresh = useRefreshWorkspace(workspaceId);
  return useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: 'admin' | 'member' }) =>
      api(`/workspaces/${workspaceId}/members/${userId}`, { method: 'PATCH', body: { role } }),
    onSuccess: refresh,
  });
}

export function useRemoveWorkspaceMember(workspaceId: string) {
  const refresh = useRefreshWorkspace(workspaceId);
  return useMutation({
    mutationFn: (userId: string) =>
      api(`/workspaces/${workspaceId}/members/${userId}`, { method: 'DELETE' }),
    onSuccess: refresh,
  });
}

export function useTransferOwnership(workspaceId: string) {
  const refresh = useRefreshWorkspace(workspaceId);
  return useMutation({
    mutationFn: (userId: string) =>
      api(`/workspaces/${workspaceId}/transfer-ownership`, { method: 'POST', body: { userId } }),
    onSuccess: refresh,
  });
}

export function useLeaveWorkspace(workspaceId: string) {
  const refresh = useRefreshWorkspace(workspaceId);
  return useMutation({
    mutationFn: () => api(`/workspaces/${workspaceId}/leave`, { method: 'POST' }),
    onSuccess: refresh,
  });
}
