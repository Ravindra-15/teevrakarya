import {
  PROJECT_ROLE_LABELS,
  type InviteDto,
  type ProjectMemberDto,
  type ProjectRole,
} from '@teevrakarya/shared';
import {
  FolderGit2,
  LogOut,
  MailPlus,
  MoreHorizontal,
  RefreshCw,
  UserMinus,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { toast } from 'sonner';
import { RoleBadge } from '@/components/common/Badges';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState, ErrorState } from '@/components/common/States';
import { UserAvatar } from '@/components/common/UserAvatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Skeleton } from '@/components/ui/skeleton';
import { useFormatters } from '@/hooks/use-formatters';
import { errorMessage } from '@/lib/errors';
import { MemberReposDialog } from '../code/MemberReposDialog';
import { useRepositories } from '../code/queries';
import { InviteDialog } from './InviteDialog';
import { useProjectContext } from './project-context';
import {
  useChangeMemberRole,
  useProjectInvites,
  useProjectMembers,
  useRemoveMember,
  useResendInvite,
  useRevokeInvite,
} from './queries';

type Pending =
  | { kind: 'remove'; member: ProjectMemberDto }
  | { kind: 'leave'; member: ProjectMemberDto }
  | { kind: 'revoke'; invite: InviteDto }
  | null;

function ListSkeleton() {
  return (
    <div className="grid gap-3" role="status" aria-label="Loading">
      {[0, 1, 2].map((index) => (
        <Skeleton key={index} className="h-14 w-full" />
      ))}
    </div>
  );
}

export function ProjectMembersPage() {
  const { project } = useProjectContext();
  const navigate = useNavigate();
  const { date } = useFormatters();
  const canInvite = project.invitableRoles.length > 0;
  const members = useProjectMembers(project.id);
  const invites = useProjectInvites(project.id, canInvite);
  const changeRole = useChangeMemberRole(project.id);
  const removeMember = useRemoveMember(project.id);
  const resend = useResendInvite(project.id);
  const revoke = useRevokeInvite(project.id);
  const [inviting, setInviting] = useState(false);
  const [pending, setPending] = useState<Pending>(null);
  const [limiting, setLimiting] = useState<ProjectMemberDto | null>(null);
  const canLimitRepos = (project.permissions as string[]).includes('repo.connect');
  const repositories = useRepositories(project.id, canLimitRepos);
  const activeRepos = (repositories.data ?? []).filter((repo) => !repo.disconnectedAt);
  const repoLabels = new Map(activeRepos.map((repo) => [repo.id, repo.label]));

  function setRole(member: ProjectMemberDto, role: ProjectRole) {
    changeRole.mutate(
      { userId: member.userId, role },
      {
        onSuccess: () =>
          toast.success(`${member.name} is now ${PROJECT_ROLE_LABELS[role].toLowerCase()}.`),
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  }

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
          <div className="space-y-1.5">
            <CardTitle className="flex items-center gap-2">
              <Users className="size-5" aria-hidden="true" /> People in this project
            </CardTitle>
            <CardDescription>
              Workspace owners and admins manage every project. Clients see names and roles, not
              contact details.
            </CardDescription>
          </div>
          {canInvite ? (
            <Button onClick={() => setInviting(true)} className="shrink-0">
              <UserPlus /> Invite people
            </Button>
          ) : null}
        </CardHeader>
        <CardContent>
          {members.isPending ? (
            <ListSkeleton />
          ) : members.isError ? (
            <ErrorState error={members.error} onRetry={() => void members.refetch()} />
          ) : (
            <ul className="divide-y">
              {members.data.map((member) => {
                const otherRoles = project.invitableRoles.filter((role) => role !== member.role);
                const canLeave = member.isYou && member.source === 'member';
                return (
                  <li key={member.userId} className="flex items-center gap-3 py-3">
                    <UserAvatar name={member.name} />
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-medium">
                        <span className="truncate">{member.name}</span>
                        {member.isYou ? <Badge variant="outline">You</Badge> : null}
                      </p>
                      <p className="truncate text-sm text-muted-foreground">
                        {member.email ??
                          (member.source === 'workspace_admin'
                            ? 'Manages the workspace'
                            : 'Project member')}
                        <span className="hidden md:inline"> · since {date(member.joinedAt)}</span>
                      </p>
                      {member.repoIds?.length ? (
                        <p className="flex items-center gap-1 truncate text-xs text-muted-foreground">
                          <FolderGit2 className="size-3.5 shrink-0" aria-hidden="true" />
                          {member.repoIds
                            .map((id) => repoLabels.get(id) ?? 'Repository')
                            .join(', ')}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1 sm:flex-row sm:items-center sm:gap-2">
                      <RoleBadge role={member.role} />
                      {member.source === 'workspace_admin' ? (
                        <span className="hidden text-xs text-muted-foreground lg:inline">
                          via workspace
                        </span>
                      ) : null}
                    </div>
                    {member.canManage || canLeave ? (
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
                        <DropdownMenuContent align="end" className="w-56">
                          {member.canManage && otherRoles.length > 0 ? (
                            <DropdownMenuSub>
                              <DropdownMenuSubTrigger>Change role</DropdownMenuSubTrigger>
                              <DropdownMenuSubContent>
                                <DropdownMenuLabel>New role</DropdownMenuLabel>
                                {otherRoles.map((role) => (
                                  <DropdownMenuItem
                                    key={role}
                                    onSelect={() => setRole(member, role)}
                                  >
                                    {PROJECT_ROLE_LABELS[role]}
                                  </DropdownMenuItem>
                                ))}
                              </DropdownMenuSubContent>
                            </DropdownMenuSub>
                          ) : null}
                          {member.canManage &&
                          canLimitRepos &&
                          member.role === 'developer' &&
                          activeRepos.length > 0 ? (
                            <DropdownMenuItem onSelect={() => setLimiting(member)}>
                              <FolderGit2 /> Repositories…
                            </DropdownMenuItem>
                          ) : null}
                          {member.canManage ? (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                variant="destructive"
                                onSelect={() => setPending({ kind: 'remove', member })}
                              >
                                <UserMinus /> Remove from project
                              </DropdownMenuItem>
                            </>
                          ) : null}
                          {canLeave ? (
                            <DropdownMenuItem
                              variant="destructive"
                              onSelect={() => setPending({ kind: 'leave', member })}
                            >
                              <LogOut /> Leave project
                            </DropdownMenuItem>
                          ) : null}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : (
                      <span className="size-8 shrink-0" aria-hidden="true" />
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      {canInvite ? (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <MailPlus className="size-5" aria-hidden="true" /> Pending invites
            </CardTitle>
            <CardDescription>
              Invites you can manage. Resending sends a fresh link and cancels the old one.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {invites.isPending ? (
              <ListSkeleton />
            ) : invites.isError ? (
              <ErrorState error={invites.error} onRetry={() => void invites.refetch()} />
            ) : invites.data.length === 0 ? (
              <EmptyState
                icon={MailPlus}
                title="No pending invites"
                description="Invite your developers, and your client, so they can follow progress."
                action={
                  <Button variant="outline" onClick={() => setInviting(true)}>
                    <UserPlus /> Invite people
                  </Button>
                }
              />
            ) : (
              <ul className="divide-y">
                {invites.data.map((invite) => (
                  <li
                    key={invite.id}
                    className="flex flex-col gap-3 py-3 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium">{invite.email}</p>
                      <p className="text-sm text-muted-foreground">
                        {invite.invitedBy ? `Invited by ${invite.invitedBy.name} · ` : ''}expires{' '}
                        {date(invite.expiresAt)}
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <RoleBadge role={invite.role} />
                      <Button
                        variant="outline"
                        size="sm"
                        disabled={resend.isPending}
                        onClick={() =>
                          resend.mutate(invite.id, {
                            onSuccess: () => toast.success(`A new invite went to ${invite.email}.`),
                            onError: (error) => toast.error(errorMessage(error)),
                          })
                        }
                      >
                        <RefreshCw /> Resend
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label={`Cancel invite for ${invite.email}`}
                        onClick={() => setPending({ kind: 'revoke', invite })}
                      >
                        <X />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      ) : null}

      {canInvite ? (
        <InviteDialog project={project} open={inviting} onOpenChange={setInviting} />
      ) : null}
      {limiting ? (
        <MemberReposDialog
          projectId={project.id}
          member={limiting}
          repositories={activeRepos}
          onOpenChange={(open) => !open && setLimiting(null)}
        />
      ) : null}

      <ConfirmDialog
        open={pending?.kind === 'remove'}
        onOpenChange={(open) => !open && setPending(null)}
        title={`Remove ${pending?.kind === 'remove' ? pending.member.name : ''}?`}
        description="They lose access to this project immediately. You can invite them again later."
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          if (pending?.kind !== 'remove') return;
          await removeMember.mutateAsync(pending.member.userId);
          toast.success(`${pending.member.name} was removed.`);
        }}
      />
      <ConfirmDialog
        open={pending?.kind === 'leave'}
        onOpenChange={(open) => !open && setPending(null)}
        title={`Leave ${project.name}?`}
        description="You will lose access to this project. Someone will need to invite you again to come back."
        confirmLabel="Leave project"
        destructive
        onConfirm={async () => {
          if (pending?.kind !== 'leave') return;
          await removeMember.mutateAsync(pending.member.userId);
          toast.success(`You left ${project.name}.`);
          void navigate('/app/projects', { replace: true });
        }}
      />
      <ConfirmDialog
        open={pending?.kind === 'revoke'}
        onOpenChange={(open) => !open && setPending(null)}
        title="Cancel this invite?"
        description={`The link sent to ${pending?.kind === 'revoke' ? pending.invite.email : ''} will stop working.`}
        confirmLabel="Cancel invite"
        destructive
        onConfirm={async () => {
          if (pending?.kind !== 'revoke') return;
          await revoke.mutateAsync(pending.invite.id);
          toast.success('Invite cancelled.');
        }}
      />
    </div>
  );
}
