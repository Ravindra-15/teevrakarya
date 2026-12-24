import {
  formatDateOnly,
  isClientRole,
  type ProgressCounts,
  type ProjectDto,
} from '@teevrakarya/shared';
import { ArrowRight, CalendarDays, IndianRupee, Inbox, Megaphone } from 'lucide-react';
import { Link } from 'react-router';
import { EmptyState, ErrorState } from '@/components/common/States';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useFormatters } from '@/hooks/use-formatters';
import { StatusBadge } from '../requests/RequestBadges';
import { useProgress } from './queries';

const SEGMENTS = [
  { key: 'accepted', label: 'Accepted', className: 'bg-success' },
  { key: 'done', label: 'Done', className: 'bg-primary' },
  { key: 'working', label: 'In progress', className: 'bg-primary/40' },
  { key: 'requested', label: 'Waiting', className: 'bg-muted-foreground/25' },
] as const;

const finished = (counts: ProgressCounts) => counts.done + counts.accepted;

function describe(counts: ProgressCounts): string {
  return SEGMENTS.map((segment) => `${counts[segment.key]} ${segment.label.toLowerCase()}`).join(
    ', ',
  );
}

/** A stacked bar: accepted, done, in progress, waiting. Screen readers get the numbers. */
function ProgressBar({ counts, label }: { counts: ProgressCounts; label: string }) {
  return (
    <div
      role="img"
      aria-label={`${label}: ${finished(counts)} of ${counts.total} done (${describe(counts)})`}
      className="flex h-2.5 overflow-hidden rounded-full bg-muted"
    >
      {SEGMENTS.map((segment) =>
        counts[segment.key] ? (
          <div
            key={segment.key}
            className={`h-full ${segment.className}`}
            style={{ width: `${(counts[segment.key] / counts.total) * 100}%` }}
          />
        ) : null,
      )}
    </div>
  );
}

/**
 * The client portal at a glance: progress per meeting ("19 Dec demo: 8 of 11 done"), what waits for
 * you, the latest release notes, and money for those allowed to see it. The server filters it all.
 */
export function ProgressPortal({ project }: { project: ProjectDto }) {
  const progress = useProgress(project.id);
  const { inr, date } = useFormatters();

  if (progress.isPending) {
    return (
      <div className="grid gap-4" role="status" aria-label="Loading progress">
        <Skeleton className="h-6 w-40" />
        <Skeleton className="h-3 w-full" />
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-20 w-full" />
      </div>
    );
  }
  if (progress.isError) {
    return <ErrorState error={progress.error} onRetry={() => void progress.refetch()} />;
  }

  const { overall, meetings, attention, latestRelease } = progress.data;
  // Shown only when there is something to show (and only ever sent to the PM and client owner).
  const commercial = progress.data.commercial?.paidChanges ? progress.data.commercial : undefined;
  if (overall.total === 0) {
    return (
      <EmptyState
        icon={Inbox}
        title="No requests yet"
        description={
          isClientRole(project.role)
            ? 'Send your first request from the board. You can follow it from start to finish here.'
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
  const percent = Math.round((finished(overall) / overall.total) * 100);
  const boardLink = (key: string) => `board?request=${encodeURIComponent(key)}`;

  return (
    <div className="grid gap-6">
      <div className="grid gap-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <p className="text-lg font-semibold">
            {finished(overall)} of {overall.total} done
          </p>
          <span className="text-sm text-muted-foreground">{percent}%</span>
        </div>
        <ProgressBar counts={overall} label="All requests" />
        <ul
          className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"
          aria-hidden="true"
        >
          {SEGMENTS.map((segment) => (
            <li key={segment.key} className="flex items-center gap-1.5">
              <span className={`size-2 rounded-full ${segment.className}`} />
              {segment.label} {overall[segment.key]}
            </li>
          ))}
        </ul>
      </div>

      {attention.length ? (
        <section aria-labelledby="attention-title" className="grid gap-3">
          <h3 id="attention-title" className="font-semibold">
            Waiting for you
          </h3>
          <div className="grid gap-3 sm:grid-cols-2">
            {attention.map((group) => (
              <div key={group.title} className="grid content-start gap-2 rounded-lg border p-3">
                <p className="text-sm font-medium">
                  {group.title}{' '}
                  <span className="font-normal text-muted-foreground">
                    ({group.requests.length})
                  </span>
                </p>
                <ul className="grid gap-1">
                  {group.requests.map((request) => (
                    <li key={request.key}>
                      <Link
                        to={boardLink(request.key)}
                        className="flex items-center gap-2 rounded-md px-1.5 py-1 text-sm hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                      >
                        <span className="font-mono text-xs text-muted-foreground">
                          {request.key}
                        </span>
                        <span className="min-w-0 flex-1 truncate">{request.title}</span>
                        <StatusBadge status={request.status} className="hidden sm:inline-flex" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        </section>
      ) : null}

      <section aria-labelledby="meetings-title" className="grid gap-3">
        <h3 id="meetings-title" className="font-semibold">
          Progress by meeting
        </h3>
        <ul className="grid gap-3">
          {meetings.map((meeting) => (
            <li key={meeting.id ?? 'none'} className="grid gap-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                <p className="flex min-w-0 items-center gap-1.5 text-sm font-medium">
                  <CalendarDays
                    className="size-4 shrink-0 text-muted-foreground"
                    aria-hidden="true"
                  />
                  <span className="truncate">{meeting.title}</span>
                  {meeting.date ? (
                    <span className="font-normal whitespace-nowrap text-muted-foreground">
                      {formatDateOnly(meeting.date)}
                    </span>
                  ) : null}
                </p>
                <span className="text-sm text-muted-foreground">
                  {finished(meeting)} of {meeting.total} done
                </span>
              </div>
              <ProgressBar counts={meeting} label={meeting.title} />
            </li>
          ))}
        </ul>
      </section>

      {latestRelease || commercial ? (
        <div className="grid gap-3 sm:grid-cols-2">
          {latestRelease ? (
            <Link
              to={`releases?note=${latestRelease.id}`}
              className="group grid gap-1 rounded-lg border p-3 hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
            >
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Megaphone className="size-3.5" aria-hidden="true" /> Latest release notes ·{' '}
                {date(latestRelease.publishedAt)}
              </span>
              <span className="flex items-center justify-between gap-2 text-sm font-medium">
                {latestRelease.title}
                <ArrowRight
                  className="size-4 shrink-0 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
                  aria-hidden="true"
                />
              </span>
            </Link>
          ) : null}
          {commercial ? (
            <div className="grid gap-1 rounded-lg border p-3">
              <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <IndianRupee className="size-3.5" aria-hidden="true" /> Paid changes (PM and client
                owner only)
              </span>
              <span className="text-sm font-medium">
                {commercial.paidChanges} {commercial.paidChanges === 1 ? 'change' : 'changes'}
                {commercial.estimatedInr ? ` · ${inr(commercial.estimatedInr)}` : ''}
                {commercial.estimatedHours ? ` · ${commercial.estimatedHours} h estimated` : ''}
              </span>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
