import { zodResolver } from '@hookform/resolvers/zod';
import {
  canInWorkspace,
  canRemoveWorkspaceMember,
  updateWorkspaceSchema,
  type UpdateWorkspaceInput,
  type WorkspaceMemberDto,
  type WorkspaceSummaryDto,
} from '@teevrakarya/shared';
import {
  Crown,
  Loader2,
  LogOut,
  MoreHorizontal,
  ShieldCheck,
  UserMinus,
  UserRound,
  Users,
} from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { WorkspaceRoleBadge } from '@/components/common/Badges';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Field } from '@/components/common/Field';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/States';
import { UserAvatar } from '@/components/common/UserAvatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useFormatters } from '@/hooks/use-formatters';
import { usePageTitle } from '@/hooks/use-page-title';
import { applyFieldErrors, errorMessage } from '@/lib/errors';
import {
  useChangeWorkspaceRole,
  useLeaveWorkspace,
  useRemoveWorkspaceMember,
  useRenameWorkspace,
  useTransferOwnership,
  useWorkspace,
  useWorkspaceMembers,
} from './queries';

export function WorkspaceSettingsPage() {
  const { workspaceId = '' } = useParams();
  const workspace = useWorkspace(workspaceId);
  usePageTitle(workspace.data?.name ?? 'Workspace');

  if (workspace.isPending) {
    return (
      <div className="grid gap-6" role="status" aria-label="Loading workspace">
        <Skeleton className="h-9 w-64" />
        <Skeleton className="h-40 w-full" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (workspace.isError)
    return <ErrorState error={workspace.error} onRetry={() => void workspace.refetch()} />;

  return <WorkspaceSettings workspace={workspace.data} />;
}

function WorkspaceSettings({ workspace }: { workspace: WorkspaceSummaryDto }) {
  const navigate = useNavigate();
  const leave = useLeaveWorkspace(workspace.id);
  const [leaving, setLeaving] = useState(false);
  const canRename = canInWorkspace(workspace.role, 'workspace.update');

  return (
    <div className="grid gap-8">
      <PageHeader
        title={workspace.name}
        description="Owners and admins manage every project in the workspace as project managers. Members see only the projects they are added to."
        actions={<WorkspaceRoleBadge role={workspace.role} />}
      />

      {canRename ? <RenameCard workspace={workspace} /> : null}
      <MembersCard workspace={workspace} />

      {workspace.role !== 'owner' ? (
        <Card>
          <CardHeader>
            <CardTitle>Leave workspace</CardTitle>
            <CardDescription>
              You will lose access to every project in {workspace.name}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button variant="outline" onClick={() => setLeaving(true)}>
              <LogOut /> Leave workspace
            </Button>
          </CardContent>
        </Card>
      ) : null}

      <ConfirmDialog
        open={leaving}
        onOpenChange={setLeaving}
        title={`Leave ${workspace.name}?`}
        description="You will be removed from all of its projects. Someone will need to invite you again to come back."
        confirmLabel="Leave workspace"
        destructive
        onConfirm={async () => {
          await leave.mutateAsync();
          toast.success(`You left ${workspace.name}.`);
          void navigate('/app/projects', { replace: true });
        }}
      />
    </div>
  );
}

function RenameCard({ workspace }: { workspace: WorkspaceSummaryDto }) {
  const rename = useRenameWorkspace(workspace.id);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting, isDirty },
    reset,
  } = useForm<UpdateWorkspaceInput>({
    resolver: zodResolver(updateWorkspaceSchema),
    values: { name: workspace.name },
  });

  const onSubmit = handleSubmit(async (values) => {
    try {
      await rename.mutateAsync(values.name);
      reset(values);
      toast.success('Workspace renamed.');
    } catch (error) {
      if (!applyFieldErrors(error, setError, ['name'])) toast.error(errorMessage(error));
    }
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>General</CardTitle>
        <CardDescription>
          Your clients see this name on invites and in their portal.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          onSubmit={(event) => void onSubmit(event)}
          noValidate
          className="flex flex-col gap-4 sm:flex-row sm:items-end"
        >
          <Field
            id="workspace-name"
            label="Workspace name"
            error={errors.name?.message}
            className="flex-1"
          >
            {(field) => <Input {...field} {...register('name')} />}
          </Field>
          <Button type="submit" disabled={isSubmitting || !isDirty}>
            {isSubmitting ? <Loader2 className="animate-spin" /> : null}
            Save
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

type PendingAction =
  | { kind: 'remove'; member: WorkspaceMemberDto }
  | { kind: 'transfer'; member: WorkspaceMemberDto }
  | null;

function MembersCard({ workspace }: { workspace: WorkspaceSummaryDto }) {
  const members = useWorkspaceMembers(workspace.id);
  const changeRole = useChangeWorkspaceRole(workspace.id);
  const remove = useRemoveWorkspaceMember(workspace.id);
  const transfer = useTransferOwnership(workspace.id);
  const [pending, setPending] = useState<PendingAction>(null);
  const { date } = useFormatters();
  const isOwner = workspace.role === 'owner';

  function setRole(member: WorkspaceMemberDto, role: 'admin' | 'member') {
    changeRole.mutate(
      { userId: member.userId, role },
      {
        onSuccess: () =>
          toast.success(`${member.name} is now ${role === 'admin' ? 'an admin' : 'a member'}.`),
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Users className="size-5" aria-hidden="true" /> People
        </CardTitle>
        <CardDescription>
          Team members join the workspace when they accept a project invite. Clients never do.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {members.isPending ? (
          <div className="grid gap-3" role="status" aria-label="Loading people">
            {[0, 1, 2].map((index) => (
              <Skeleton key={index} className="h-14 w-full" />
            ))}
          </div>
        ) : members.isError ? (
          <ErrorState error={members.error} onRetry={() => void members.refetch()} />
        ) : members.data.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No one here yet"
            description="Invite people from a project's Members page."
          />
        ) : (
          <ul className="divide-y">
            {members.data.map((member) => {
              const canRemove =
                !member.isYou && canRemoveWorkspaceMember(workspace.role, member.role);
              const canChange = isOwner && !member.isYou && member.role !== 'owner';
              return (
                <li key={member.userId} className="flex items-center gap-3 py-3">
                  <UserAvatar name={member.name} />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      <span className="truncate">{member.name}</span>
                      {member.isYou ? <Badge variant="outline">You</Badge> : null}
                    </p>
                    <p className="truncate text-sm text-muted-foreground">
                      {member.email}
                      <span className="hidden sm:inline"> · joined {date(member.joinedAt)}</span>
                    </p>
                  </div>
                  <WorkspaceRoleBadge role={member.role} />
                  {canRemove || canChange ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button
                          variant="ghost"
                          size="icon-sm"
                          aria-label={`Actions for ${member.name}`}
                        >
                          <MoreHorizontal />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-52">
                        {canChange && member.role === 'member' ? (
                          <DropdownMenuItem onSelect={() => setRole(member, 'admin')}>
                            <ShieldCheck /> Make admin
                          </DropdownMenuItem>
                        ) : null}
                        {canChange && member.role === 'admin' ? (
                          <DropdownMenuItem onSelect={() => setRole(member, 'member')}>
                            <UserRound /> Make member
                          </DropdownMenuItem>
                        ) : null}
                        {canChange ? (
                          <DropdownMenuItem
                            onSelect={() => setPending({ kind: 'transfer', member })}
                          >
                            <Crown /> Transfer ownership
                          </DropdownMenuItem>
                        ) : null}
                        {canRemove ? (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              variant="destructive"
                              onSelect={() => setPending({ kind: 'remove', member })}
                            >
                              <UserMinus /> Remove from workspace
                            </DropdownMenuItem>
                          </>
                        ) : null}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : (
                    <span className="size-8" aria-hidden="true" />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>

      <ConfirmDialog
        open={pending?.kind === 'remove'}
        onOpenChange={(open) => !open && setPending(null)}
        title={`Remove ${pending?.member.name ?? ''}?`}
        description="They will lose access to every project in this workspace straight away."
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          if (pending?.kind !== 'remove') return;
          await remove.mutateAsync(pending.member.userId);
          toast.success(`${pending.member.name} was removed.`);
        }}
      />
      <ConfirmDialog
        open={pending?.kind === 'transfer'}
        onOpenChange={(open) => !open && setPending(null)}
        title={`Make ${pending?.member.name ?? ''} the owner?`}
        description="There is only one owner. You will become an admin, and only the new owner can change roles."
        confirmLabel="Transfer ownership"
        onConfirm={async () => {
          if (pending?.kind !== 'transfer') return;
          await transfer.mutateAsync(pending.member.userId);
          toast.success(`${pending.member.name} now owns ${workspace.name}.`);
        }}
      />
    </Card>
  );
}
