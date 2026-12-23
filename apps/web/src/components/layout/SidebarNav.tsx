import { WORKSPACE_ROLE_LABELS } from '@teevrakarya/shared';
import { Building2, FolderKanban, Plus, UserRound } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { NavLink } from 'react-router';
import { Skeleton } from '@/components/ui/skeleton';
import { CreateWorkspaceDialog } from '@/features/workspaces/CreateWorkspaceDialog';
import { useWorkspaces } from '@/features/workspaces/queries';
import { cn } from '@/lib/utils';

function NavItem({
  to,
  icon,
  children,
  onNavigate,
  end,
}: {
  to: string;
  icon: ReactNode;
  children: ReactNode;
  onNavigate?: () => void;
  end?: boolean;
}) {
  return (
    <NavLink
      to={to}
      end={end}
      onClick={onNavigate}
      className={({ isActive }) =>
        cn(
          'flex min-h-10 items-center gap-3 rounded-md px-3 text-sm font-medium transition-colors [&_svg]:size-4 [&_svg]:shrink-0',
          isActive
            ? 'bg-accent text-accent-foreground'
            : 'text-muted-foreground hover:bg-muted hover:text-foreground',
        )
      }
    >
      {icon}
      <span className="min-w-0 truncate">{children}</span>
    </NavLink>
  );
}

export function SidebarNav({ onNavigate }: { onNavigate?: () => void }) {
  const workspaces = useWorkspaces();
  const [creating, setCreating] = useState(false);

  return (
    <nav className="flex flex-1 flex-col gap-6 overflow-y-auto p-3" aria-label="Main">
      <div className="grid gap-1">
        <NavItem to="/app/projects" icon={<FolderKanban />} onNavigate={onNavigate}>
          Projects
        </NavItem>
        <NavItem to="/app/account" icon={<UserRound />} onNavigate={onNavigate}>
          Account
        </NavItem>
      </div>

      <div className="grid gap-1">
        <div className="flex items-center justify-between px-3 pb-1">
          <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Workspaces
          </span>
          <button
            type="button"
            onClick={() => setCreating(true)}
            className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label="Create a workspace"
          >
            <Plus className="size-4" />
          </button>
        </div>
        {workspaces.isPending ? (
          <div className="grid gap-2 px-3">
            <Skeleton className="h-8 w-full" />
            <Skeleton className="h-8 w-2/3" />
          </div>
        ) : workspaces.data?.length ? (
          workspaces.data.map((workspace) => (
            <NavItem
              key={workspace.id}
              to={`/app/workspaces/${workspace.id}`}
              icon={<Building2 />}
              onNavigate={onNavigate}
            >
              {workspace.name}
              <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                {WORKSPACE_ROLE_LABELS[workspace.role]}
              </span>
            </NavItem>
          ))
        ) : (
          <p className="px-3 text-sm text-muted-foreground">
            You work in projects shared with you.{' '}
            <button
              type="button"
              className="font-medium text-primary hover:underline"
              onClick={() => setCreating(true)}
            >
              Start your own agency
            </button>
          </p>
        )}
      </div>
      <CreateWorkspaceDialog open={creating} onOpenChange={setCreating} />
    </nav>
  );
}
