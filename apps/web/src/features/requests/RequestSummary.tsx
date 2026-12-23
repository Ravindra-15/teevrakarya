import {
  REQUEST_STATUSES,
  REQUEST_STATUS_LABELS,
  isClientRole,
  type ProjectDto,
} from '@teevrakarya/shared';
import { ArrowRight, Inbox } from 'lucide-react';
import { Link } from 'react-router';
import { EmptyState, ErrorState } from '@/components/common/States';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useRequests } from './queries';

/** Progress at a glance: how many requests are done, and how many sit in each column. */
export function RequestSummary({ project }: { project: ProjectDto }) {
  const requests = useRequests(project.id);

  if (requests.isPending) {
    return (
      <div className="grid gap-3" role="status" aria-label="Loading requests">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-2 w-full" />
        <Skeleton className="h-16 w-full" />
      </div>
    );
  }
  if (requests.isError)
    return <ErrorState error={requests.error} onRetry={() => void requests.refetch()} />;

  const all = requests.data;
  if (all.length === 0) {
    return (
      <EmptyState
        icon={Inbox}
        title="No requests yet"
        description={
          isClientRole(project.role)
            ? 'Send your first request from the board. You can follow it from start to finish.'
            : 'Client feedback turns into requests on the board, with the commits that deliver them.'
        }
        action={
          <Button asChild variant="outline">
            <Link to="board">Open the board</Link>
          </Button>
        }
      />
    );
  }

  const counts = Object.fromEntries(
    REQUEST_STATUSES.map((status) => [
      status,
      all.filter((request) => request.status === status).length,
    ]),
  ) as Record<(typeof REQUEST_STATUSES)[number], number>;
  const finished = counts.done + counts.client_accepted;
  const percent = Math.round((finished / all.length) * 100);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-end justify-between gap-2">
        <p className="text-lg font-semibold">
          {finished} of {all.length} done
        </p>
        <span className="text-sm text-muted-foreground">{percent}%</span>
      </div>
      <div
        className="h-2 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        aria-label="Requests done"
      >
        <div
          className="h-full rounded-full bg-primary transition-[width]"
          style={{ width: `${percent}%` }}
        />
      </div>
      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {REQUEST_STATUSES.map((status) => (
          <div key={status} className="rounded-lg border px-3 py-2">
            <dt className="text-xs text-muted-foreground">{REQUEST_STATUS_LABELS[status]}</dt>
            <dd className="text-lg font-semibold">{counts[status]}</dd>
          </div>
        ))}
      </dl>
      <div>
        <Button asChild variant="outline">
          <Link to="board">
            Open the board <ArrowRight />
          </Link>
        </Button>
      </div>
    </div>
  );
}
