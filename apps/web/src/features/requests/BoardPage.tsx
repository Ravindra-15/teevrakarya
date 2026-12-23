import {
  REQUEST_TYPES,
  REQUEST_TYPE_LABELS,
  formatDateOnly,
  isReopen,
  type RequestDto,
  type RequestStatus,
  type RequestType,
} from '@teevrakarya/shared';
import { CalendarDays, Columns3, Inbox, List, Plus, Search, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { NativeSelect } from '@/components/common/NativeSelect';
import { EmptyState, ErrorState } from '@/components/common/States';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useCurrentUser } from '@/features/auth/use-auth';
import { useProjectContext } from '@/features/projects/project-context';
import { usePageTitle } from '@/hooks/use-page-title';
import {
  EMPTY_FILTERS,
  filterRequests,
  groupByStatus,
  hasActiveFilters,
  type RequestFilters,
} from './board-utils';
import { KanbanBoard } from './KanbanBoard';
import { MeetingsDialog } from './MeetingsDialog';
import { NewRequestDialog } from './NewRequestDialog';
import { useMeetings, useMoveRequest, useRequests } from './queries';
import { ReopenDialog } from './ReopenDialog';
import { RequestList } from './RequestList';
import { RequestSheet } from './RequestSheet';

function BoardSkeleton() {
  return (
    <div className="flex gap-3 overflow-hidden" role="status" aria-label="Loading the board">
      {[0, 1, 2, 3].map((column) => (
        <div key={column} className="grid w-72 shrink-0 gap-2 rounded-xl bg-muted/60 p-3">
          <Skeleton className="h-5 w-24" />
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-24 w-full" />
        </div>
      ))}
    </div>
  );
}

export function BoardPage() {
  const { project } = useProjectContext();
  usePageTitle(`Board · ${project.name}`);
  const user = useCurrentUser();
  const requests = useRequests(project.id);
  const meetings = useMeetings(project.id);
  const move = useMoveRequest(project.id);
  const [params, setParams] = useSearchParams();
  const [filters, setFilters] = useState<RequestFilters>(EMPTY_FILTERS);
  const [creating, setCreating] = useState(false);
  const [meetingsOpen, setMeetingsOpen] = useState(false);
  const [reopening, setReopening] = useState<RequestDto | null>(null);

  const openKey = params.get('request');
  const view = params.get('view') === 'list' ? 'list' : 'board';
  const canCreate =
    project.permissions.includes('request.submit') ||
    project.permissions.includes('request.createInternal');

  const all = useMemo(() => requests.data ?? [], [requests.data]);
  const visible = useMemo(() => filterRequests(all, filters), [all, filters]);
  const columns = useMemo(() => groupByStatus(visible), [visible]);
  const people = useMemo(() => {
    const map = new Map<string, string>();
    for (const request of all)
      for (const person of request.assignees) map.set(person.id, person.name);
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [all]);

  function setParam(name: string, value: string | null) {
    setParams(
      (previous) => {
        const next = new URLSearchParams(previous);
        if (value === null) next.delete(name);
        else next.set(name, value);
        return next;
      },
      { replace: name === 'view' },
    );
  }

  function handleMove(request: RequestDto, status: RequestStatus, rank?: number) {
    if (isReopen(request.status, status)) {
      setReopening(request);
      return;
    }
    move.mutate({
      key: request.key,
      version: request.version,
      status,
      ...(rank !== undefined ? { rank } : {}),
    });
  }

  return (
    <div className="grid gap-5">
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={filters.search}
              onChange={(event) => setFilters({ ...filters, search: event.target.value })}
              placeholder="Search TK-12 or title"
              aria-label="Search requests"
              className="pl-9"
            />
          </div>
          <NativeSelect
            aria-label="Filter by type"
            value={filters.type}
            onChange={(event) =>
              setFilters({ ...filters, type: event.target.value as RequestType | 'all' })
            }
            className="w-[calc(50%-0.25rem)] sm:w-36"
          >
            <option value="all">All types</option>
            {REQUEST_TYPES.map((type) => (
              <option key={type} value={type}>
                {REQUEST_TYPE_LABELS[type]}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            aria-label="Filter by person"
            value={filters.assignee}
            onChange={(event) => setFilters({ ...filters, assignee: event.target.value })}
            className="w-[calc(50%-0.25rem)] sm:w-40"
          >
            <option value="all">Everyone</option>
            <option value="unassigned">Unassigned</option>
            {people.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </NativeSelect>
          <NativeSelect
            aria-label="Filter by meeting"
            value={filters.meeting}
            onChange={(event) => setFilters({ ...filters, meeting: event.target.value })}
            className="w-full sm:w-48"
          >
            <option value="all">All meetings</option>
            <option value="none">No meeting</option>
            {(meetings.data ?? []).map((meeting) => (
              <option key={meeting.id} value={meeting.id}>
                {meeting.title} · {formatDateOnly(meeting.date)}
              </option>
            ))}
          </NativeSelect>
          {hasActiveFilters(filters) ? (
            <Button variant="ghost" size="sm" onClick={() => setFilters(EMPTY_FILTERS)}>
              <X /> Clear
            </Button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-md border p-0.5" role="group" aria-label="View">
            <Button
              size="sm"
              variant={view === 'board' ? 'secondary' : 'ghost'}
              aria-pressed={view === 'board'}
              onClick={() => setParam('view', null)}
            >
              <Columns3 /> Board
            </Button>
            <Button
              size="sm"
              variant={view === 'list' ? 'secondary' : 'ghost'}
              aria-pressed={view === 'list'}
              onClick={() => setParam('view', 'list')}
            >
              <List /> List
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" onClick={() => setMeetingsOpen(true)}>
              <CalendarDays /> Meetings
            </Button>
            {canCreate ? (
              <Button size="sm" onClick={() => setCreating(true)}>
                <Plus />{' '}
                {project.permissions.includes('request.submit') ? 'New request' : 'New task'}
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {requests.isPending ? (
        <BoardSkeleton />
      ) : requests.isError ? (
        <ErrorState error={requests.error} onRetry={() => void requests.refetch()} />
      ) : all.length === 0 ? (
        <EmptyState
          icon={Inbox}
          title="No requests yet"
          description={
            canCreate
              ? 'Add the first request. Clients can send feedback here too, and every request gets an ID like TK-1.'
              : 'Requests appear here as soon as they are created.'
          }
          action={
            canCreate ? (
              <Button onClick={() => setCreating(true)}>
                <Plus /> New request
              </Button>
            ) : null
          }
        />
      ) : visible.length === 0 ? (
        <EmptyState
          icon={Search}
          title="Nothing matches these filters"
          description="Try a different search, or clear the filters."
          action={
            <Button variant="outline" onClick={() => setFilters(EMPTY_FILTERS)}>
              Clear filters
            </Button>
          }
        />
      ) : view === 'list' ? (
        <RequestList requests={visible} onOpen={(request) => setParam('request', request.key)} />
      ) : (
        <KanbanBoard
          columns={columns}
          role={project.role}
          userId={user.id}
          onOpen={(request) => setParam('request', request.key)}
          onMove={handleMove}
        />
      )}

      <RequestSheet
        project={project}
        requestKey={openKey}
        onClose={() => setParam('request', null)}
        onReopen={setReopening}
      />
      {canCreate ? (
        <NewRequestDialog
          project={project}
          open={creating}
          onOpenChange={setCreating}
          onCreated={(key) => setParam('request', key)}
        />
      ) : null}
      <MeetingsDialog project={project} open={meetingsOpen} onOpenChange={setMeetingsOpen} />
      <ReopenDialog projectId={project.id} request={reopening} onClose={() => setReopening(null)} />
    </div>
  );
}
