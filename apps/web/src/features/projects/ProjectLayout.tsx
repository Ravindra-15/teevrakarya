import { ArrowLeft, FolderX } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link, NavLink, Outlet, useLocation, useParams } from 'react-router';
import { RoleBadge } from '@/components/common/Badges';
import { EmptyState, ErrorState } from '@/components/common/States';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { usePageTitle } from '@/hooks/use-page-title';
import { isApiError } from '@/lib/errors';
import { cn } from '@/lib/utils';
import type { ProjectOutletContext } from './project-context';
import { useCurrentUser } from '../auth/use-auth';
import { CODE_PERMISSIONS } from '../code/code-text';
import { FEEDBACK_PERMISSIONS } from '../feedback/feedback-text';
import { OnlineNow } from '../realtime/OnlineNow';
import { useProjectRoom } from '../realtime/use-project-room';
import { HISTORY_PERMISSIONS } from '../requests/history-text';
import { useProject } from './queries';

/** Tabs with `permissions` show only to roles holding at least one of them. */
const TABS: { to: string; label: string; end: boolean; permissions?: readonly string[] }[] = [
  { to: '', label: 'Overview', end: true },
  { to: 'board', label: 'Board', end: false },
  { to: 'feedback', label: 'Feedback', end: false, permissions: FEEDBACK_PERMISSIONS },
  { to: 'code', label: 'Code', end: false, permissions: CODE_PERMISSIONS },
  { to: 'map', label: 'Map', end: false, permissions: ['progress.viewSummary'] },
  { to: 'releases', label: 'Release notes', end: false, permissions: ['release.view'] },
  {
    to: 'assistant',
    label: 'Assistant',
    end: false,
    permissions: ['assistant.ask', 'report.daily'],
  },
  { to: 'members', label: 'People', end: false },
  { to: 'history', label: 'History', end: false, permissions: HISTORY_PERMISSIONS },
];

/** On narrow screens the tabs scroll sideways; the current one is always brought into view. */
function useActiveTabInView(ready: boolean) {
  const navRef = useRef<HTMLElement>(null);
  const { pathname } = useLocation();
  useEffect(() => {
    if (!ready) return;
    const nav = navRef.current;
    const active = nav?.querySelector<HTMLElement>('[aria-current="page"]');
    if (!nav || !active) return;
    const navBox = nav.getBoundingClientRect();
    const tabBox = active.getBoundingClientRect();
    if (tabBox.left >= navBox.left && tabBox.right <= navBox.right) return;
    nav.scrollLeft += tabBox.left - navBox.left - (navBox.width - tabBox.width) / 2;
  }, [pathname, ready]);
  return navRef;
}

export function ProjectLayout() {
  const { projectId = '' } = useParams();
  const project = useProject(projectId);
  // The tabs exist once the project has loaded.
  const tabsRef = useActiveTabInView(project.isSuccess);
  const user = useCurrentUser();
  const online = useProjectRoom(projectId).filter((person) => person.id !== user.id);
  usePageTitle(project.data?.name ?? 'Project');

  if (project.isPending) {
    return (
      <div className="grid gap-6" role="status" aria-label="Loading project">
        <Skeleton className="h-5 w-32" />
        <Skeleton className="h-9 w-72" />
        <Skeleton className="h-10 w-56" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }

  if (project.isError) {
    // 404 means "does not exist or not yours"; the API never says which.
    return isApiError(project.error, 'NOT_FOUND') ? (
      <EmptyState
        icon={FolderX}
        title="Project not found"
        description="It may have been removed, or you do not have access to it."
        action={
          <Button asChild variant="outline">
            <Link to="/app/projects">Back to projects</Link>
          </Button>
        }
      />
    ) : (
      <ErrorState error={project.error} onRetry={() => void project.refetch()} />
    );
  }

  const context: ProjectOutletContext = { project: project.data };
  return (
    <div className="grid gap-6">
      <div className="grid gap-3">
        <Link
          to="/app/projects"
          className="inline-flex w-fit items-center gap-1.5 rounded-md text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" /> {project.data.workspace.name}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{project.data.name}</h1>
          <RoleBadge role={project.data.role} />
          <span className="sm:ml-auto">
            <OnlineNow people={online} />
          </span>
        </div>
      </div>

      <nav
        ref={tabsRef}
        aria-label="Project sections"
        className="-mx-4 overflow-x-auto border-b px-4 sm:mx-0 sm:px-0"
      >
        <ul className="flex gap-1">
          {TABS.filter(
            (tab) =>
              !tab.permissions ||
              tab.permissions.some((permission) =>
                (project.data.permissions as string[]).includes(permission),
              ),
          ).map((tab) => (
            <li key={tab.label}>
              <NavLink
                to={tab.to}
                end={tab.end}
                className={({ isActive }) =>
                  cn(
                    '-mb-px inline-flex h-10 items-center border-b-2 px-3 text-sm font-medium whitespace-nowrap transition-colors',
                    isActive
                      ? 'border-primary text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground',
                  )
                }
              >
                {tab.label}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>

      <Outlet context={context} />
    </div>
  );
}
