import type {
  CreateInviteInput,
  CreateProjectInput,
  InviteDto,
  ProjectDto,
  ProjectMemberDto,
  ProjectRole,
  UpdateProjectInput,
} from '@teevrakarya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api';

export const projectKeys = {
  all: ['projects'] as const,
  detail: (id: string) => ['projects', id] as const,
  members: (id: string) => ['projects', id, 'members'] as const,
  invites: (id: string) => ['projects', id, 'invites'] as const,
};

export function useProjects() {
  return useQuery({
    queryKey: projectKeys.all,
    queryFn: () => api<{ projects: ProjectDto[] }>('/projects').then((res) => res.projects),
  });
}

export function useProject(projectId: string) {
  return useQuery({
    queryKey: projectKeys.detail(projectId),
    queryFn: () =>
      api<{ project: ProjectDto }>(`/projects/${projectId}`).then((res) => res.project),
  });
}

export function useProjectMembers(projectId: string) {
  return useQuery({
    queryKey: projectKeys.members(projectId),
    queryFn: () =>
      api<{ members: ProjectMemberDto[] }>(`/projects/${projectId}/members`).then(
        (res) => res.members,
      ),
  });
}

export function useProjectInvites(projectId: string, enabled: boolean) {
  return useQuery({
    queryKey: projectKeys.invites(projectId),
    queryFn: () =>
      api<{ invites: InviteDto[] }>(`/projects/${projectId}/invites`).then((res) => res.invites),
    enabled,
  });
}

export function useCreateProject() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ workspaceId, ...body }: CreateProjectInput & { workspaceId: string }) =>
      api<{ project: ProjectDto }>(`/workspaces/${workspaceId}/projects`, {
        method: 'POST',
        body,
      }).then((res) => res.project),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: projectKeys.all }),
  });
}

export function useUpdateProject(projectId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: UpdateProjectInput) =>
      api<{ project: ProjectDto }>(`/projects/${projectId}`, { method: 'PATCH', body }).then(
        (res) => res.project,
      ),
    onSuccess: (project) => {
      queryClient.setQueryData(projectKeys.detail(projectId), project);
      void queryClient.invalidateQueries({ queryKey: projectKeys.all, exact: true });
    },
  });
}

function useInvalidateTeam(projectId: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: projectKeys.members(projectId) }),
      queryClient.invalidateQueries({ queryKey: projectKeys.invites(projectId) }),
    ]);
}

export function useCreateInvite(projectId: string) {
  const invalidate = useInvalidateTeam(projectId);
  return useMutation({
    mutationFn: (body: CreateInviteInput) =>
      api<{ invite: InviteDto }>(`/projects/${projectId}/invites`, { method: 'POST', body }).then(
        (res) => res.invite,
      ),
    onSuccess: invalidate,
  });
}

export function useResendInvite(projectId: string) {
  const invalidate = useInvalidateTeam(projectId);
  return useMutation({
    mutationFn: (inviteId: string) =>
      api(`/projects/${projectId}/invites/${inviteId}/resend`, { method: 'POST' }),
    onSuccess: invalidate,
  });
}

export function useRevokeInvite(projectId: string) {
  const invalidate = useInvalidateTeam(projectId);
  return useMutation({
    mutationFn: (inviteId: string) =>
      api(`/projects/${projectId}/invites/${inviteId}`, { method: 'DELETE' }),
    onSuccess: invalidate,
  });
}

export function useChangeMemberRole(projectId: string) {
  const invalidate = useInvalidateTeam(projectId);
  return useMutation({
    mutationFn: ({ userId, role }: { userId: string; role: ProjectRole }) =>
      api(`/projects/${projectId}/members/${userId}`, { method: 'PATCH', body: { role } }),
    onSuccess: invalidate,
  });
}

export function useRemoveMember(projectId: string) {
  const invalidate = useInvalidateTeam(projectId);
  return useMutation({
    mutationFn: (userId: string) =>
      api(`/projects/${projectId}/members/${userId}`, { method: 'DELETE' }),
    onSuccess: invalidate,
  });
}
