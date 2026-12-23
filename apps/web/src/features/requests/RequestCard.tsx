import {
  REQUEST_STATUS_LABELS,
  formatDateOnly,
  isOverdue,
  type RequestDto,
  type RequestStatus,
} from '@teevrakarya/shared';
import {
  ArrowRightLeft,
  BadgeIndianRupee,
  CalendarClock,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  MessageSquare,
  ShieldQuestion,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { UserAvatar } from '@/components/common/UserAvatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { useFormatters } from '@/hooks/use-formatters';
import { cn } from '@/lib/utils';
import { codeBadgeText } from '@/features/code/code-text';
import { PriorityBadge, TeamOnlyBadge, TypeBadge } from './RequestBadges';

/** "Move to…" menu: the keyboard- and touch-friendly alternative to dragging. */
export function MoveMenu({
  request,
  onMove,
}: {
  request: RequestDto;
  onMove: (status: RequestStatus) => void;
}) {
  if (request.can.moveTo.length === 0) return null;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon-xs" aria-label={`Move ${request.key}`}>
          <ArrowRightLeft />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuLabel>Move {request.key} to</DropdownMenuLabel>
        {request.can.moveTo.map((status) => (
          <DropdownMenuItem key={status} onSelect={() => onMove(status)}>
            {REQUEST_STATUS_LABELS[status]}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function AssigneeStack({ request }: { request: RequestDto }) {
  if (request.assignees.length === 0) return null;
  const shown = request.assignees.slice(0, 3);
  return (
    <span
      className="flex -space-x-1.5"
      aria-label={`Assigned to ${request.assignees.map((a) => a.name).join(', ')}`}
    >
      {shown.map((person) => (
        <UserAvatar key={person.id} name={person.name} className="size-6 ring-2 ring-card" />
      ))}
      {request.assignees.length > 3 ? (
        <span className="flex size-6 items-center justify-center rounded-full bg-muted text-[10px] ring-2 ring-card">
          +{request.assignees.length - 3}
        </span>
      ) : null}
    </span>
  );
}

export function RequestCard({
  request,
  onOpen,
  onMove,
  dragHandle,
  overlay = false,
}: {
  request: RequestDto;
  onOpen?: () => void;
  onMove?: (status: RequestStatus) => void;
  dragHandle?: ReactNode;
  overlay?: boolean;
}) {
  const { timeZone } = useFormatters();
  const overdue =
    request.dueDate !== null &&
    !['done', 'client_accepted'].includes(request.status) &&
    isOverdue(request.dueDate, timeZone);
  const waitingForClient = request.needsConfirmation && !request.confirmedAt;

  return (
    <article
      className={cn(
        'rounded-lg border bg-card p-3 text-card-foreground shadow-xs transition-shadow',
        overlay ? 'rotate-1 shadow-lg ring-2 ring-primary/30' : 'hover:shadow-md',
      )}
    >
      <div className="flex items-start gap-1">
        <button
          type="button"
          onClick={onOpen}
          className="min-w-0 flex-1 rounded-sm text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <span className="font-mono text-xs text-muted-foreground">{request.key}</span>
          <span className="mt-0.5 line-clamp-2 block text-sm leading-snug font-medium">
            {request.title}
          </span>
        </button>
        {dragHandle}
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5">
        <TypeBadge type={request.type} />
        {request.priority === 'high' || request.priority === 'urgent' ? (
          <PriorityBadge priority={request.priority} />
        ) : null}
        {request.internal ? <TeamOnlyBadge /> : null}
        {waitingForClient ? (
          <Badge variant="outline" className="gap-1">
            <ShieldQuestion aria-hidden="true" /> Needs client OK
          </Badge>
        ) : null}
        {request.isPaidChange || request.approvedChange ? (
          <Badge variant="outline" className="gap-1">
            <BadgeIndianRupee aria-hidden="true" />{' '}
            {request.isPaidChange ? 'Paid change' : 'Approved change'}
          </Badge>
        ) : null}
      </div>

      <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-3">
          {request.dueDate ? (
            <span
              className={cn('flex items-center gap-1', overdue && 'font-medium text-destructive')}
            >
              <CalendarClock className="size-3.5" aria-hidden="true" />
              {formatDateOnly(request.dueDate)}
              {overdue ? <span className="sr-only">(overdue)</span> : null}
            </span>
          ) : null}
          {request.commentCount > 0 ? (
            <span
              className="flex items-center gap-1"
              aria-label={`${request.commentCount} comments`}
            >
              <MessageSquare className="size-3.5" aria-hidden="true" />
              {request.commentCount}
            </span>
          ) : null}
          <CodeBadge request={request} />
        </span>
        <span className="flex items-center gap-1.5">
          <AssigneeStack request={request} />
          {onMove && !overlay ? <MoveMenu request={request} onMove={onMove} /> : null}
        </span>
      </div>
    </article>
  );
}

/** Linked code at a glance: commits, an open pull request, or merged. */
function CodeBadge({ request }: { request: RequestDto }) {
  const text = codeBadgeText(request.code);
  if (!text) return null;
  const Icon =
    request.code.progress === 'merged'
      ? GitMerge
      : request.code.progress === 'in_review'
        ? GitPullRequest
        : GitCommitHorizontal;
  return (
    <span
      className={cn(
        'flex items-center gap-1',
        request.code.progress === 'merged' && 'font-medium text-success',
      )}
      title="Linked code"
    >
      <Icon className="size-3.5" aria-hidden="true" />
      {text}
    </span>
  );
}
