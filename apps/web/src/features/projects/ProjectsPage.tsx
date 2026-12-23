import type { ProjectDto, WorkspaceSummaryDto } from '@teevrakarya/shared';
import { ArrowRight, FolderKanban, Plus } from 'lucide-react';
import { m } from 'framer-motion';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { BudgetBadge, RoleBadge } from '@/components/common/Badges';
import { EmptyState, ErrorState, PageHeader } from '@/components/common/States';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useCurrentUser } from '@/features/auth/use-auth';
import { useWorkspaces } from '@/features/workspaces/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { usePageTitle } from '@/hooks/use-page-title';
import { CreateProjectDialog } from './CreateProjectDialog';
import { useProjects } from './queries';

interface Group {
  id: string;
  name: string;
  shared: boolean;
  projects: ProjectDto[];
}

function groupProjects(projects: ProjectDto[], workspaces: WorkspaceSummaryDto[]): Group[] {
  const mine = new Set(workspaces.map((workspace) => workspace.id));
  const groups = new Map<string, Group>();
  for (const project of projects) {
    const group = groups.get(project.workspace.id) ?? {
      id: project.workspace.id,
      name: project.workspace.name,
      shared: !mine.has(project.workspace.id),
      projects: [],
    };
    group.projects.push(project);
    groups.set(project.workspace.id, group);
  }
  // Your own workspaces first, then projects shared with you.
  return [...groups.values()].sort(
    (a, b) => Number(a.shared) - Number(b.shared) || a.name.localeCompare(b.name),
  );
}

function ProjectCard({ project, index }: { project: ProjectDto; index: number }) {
  const { date } = useFormatters();
  return (
    <m.li
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: index * 0.04, duration: 0.2 }}
    >
      <Link
        to={`/app/projects/${project.id}`}
        className="group block h-full rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
      >
        <Card className="h-full gap-4 transition-all group-hover:-translate-y-0.5 group-hover:shadow-md">
          <CardHeader className="gap-2">
            <div className="flex items-start justify-between gap-3">
              <CardTitle className="text-base leading-snug">{project.name}</CardTitle>
              <ArrowRight
                className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
                aria-hidden="true"
              />
            </div>
            <p className="line-clamp-2 min-h-10 text-sm text-muted-foreground">
              {project.description || 'No description yet.'}
            </p>
          </CardHeader>
          <CardContent className="mt-auto flex flex-wrap items-center gap-2">
            <RoleBadge role={project.role} />
            {'budgetStatus' in project ? (
              <BudgetBadge status={project.budgetStatus ?? null} />
            ) : null}
            <span className="ml-auto text-xs text-muted-foreground">
              Since {date(project.createdAt)}
            </span>
          </CardContent>
        </Card>
      </Link>
    </m.li>
  );
}

function ProjectsSkeleton() {
  return (
    <ul
      className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3"
      role="status"
      aria-label="Loading projects"
    >
      {[0, 1, 2].map((index) => (
        <li key={index}>
          <Skeleton className="h-44 w-full rounded-xl" />
        </li>
      ))}
    </ul>
  );
}

export function ProjectsPage() {
  usePageTitle('Projects');
  const user = useCurrentUser();
  const projects = useProjects();
  const workspaces = useWorkspaces();
  const [creating, setCreating] = useState(false);

  const adminWorkspaces = useMemo(
    () => (workspaces.data ?? []).filter((workspace) => workspace.role !== 'member'),
    [workspaces.data],
  );
  const groups = useMemo(
    () => groupProjects(projects.data ?? [], workspaces.data ?? []),
    [projects.data, workspaces.data],
  );
  const canCreate = adminWorkspaces.length > 0;

  return (
    <div className="grid gap-8">
      <PageHeader
        title="Projects"
        description={`Welcome, ${user.name.split(' ')[0] ?? user.name}. Here is everything you are part of.`}
        actions={
          canCreate ? (
            <Button onClick={() => setCreating(true)}>
              <Plus /> New project
            </Button>
          ) : null
        }
      />

      {projects.isPending || workspaces.isPending ? (
        <ProjectsSkeleton />
      ) : projects.isError ? (
        <ErrorState error={projects.error} onRetry={() => void projects.refetch()} />
      ) : groups.length === 0 ? (
        <EmptyState
          icon={FolderKanban}
          title={canCreate ? 'Create your first project' : 'No projects yet'}
          description={
            canCreate
              ? 'Add a project for each client product, then invite your team and your client.'
              : 'When an agency invites you to a project, it appears here.'
          }
          action={
            canCreate ? (
              <Button onClick={() => setCreating(true)}>
                <Plus /> New project
              </Button>
            ) : null
          }
        />
      ) : (
        groups.map((group) => (
          <section key={group.id} aria-labelledby={`group-${group.id}`} className="grid gap-4">
            <div className="flex items-center gap-2">
              <h2 id={`group-${group.id}`} className="text-lg font-semibold">
                {group.name}
              </h2>
              {group.shared ? <Badge variant="outline">Shared with you</Badge> : null}
            </div>
            <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {group.projects.map((project, index) => (
                <ProjectCard key={project.id} project={project} index={index} />
              ))}
            </ul>
          </section>
        ))
      )}

      {canCreate ? (
        <CreateProjectDialog
          open={creating}
          onOpenChange={setCreating}
          workspaces={adminWorkspaces}
        />
      ) : null}
    </div>
  );
}
