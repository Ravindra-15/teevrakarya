import { PROJECT_ROLE_LABELS, formatDateOnly, type FeedbackSummaryDto } from '@teevrakarya/shared';
import { ChevronRight, Images, Loader2, Lock, MessageSquareText } from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import { EmptyState, ErrorState } from '@/components/common/States';
import { UserAvatar } from '@/components/common/UserAvatar';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { useProjectContext } from '@/features/projects/project-context';
import { useFormatters } from '@/hooks/use-formatters';
import { usePageTitle } from '@/hooks/use-page-title';
import { cn } from '@/lib/utils';
import { FeedbackComposer } from './FeedbackComposer';
import { FEEDBACK_PERMISSIONS, statusText } from './feedback-text';
import { useFeedbackList } from './queries';

const TONES = {
  working: 'bg-info-soft text-foreground',
  todo: 'bg-warning-soft text-foreground',
  done: 'bg-success-soft text-success',
  problem: 'bg-destructive/10 text-destructive',
} as const;

export function FeedbackStatusBadge({ feedback }: { feedback: FeedbackSummaryDto }) {
  const { label, tone } = statusText(feedback);
  return (
    <Badge className={cn('gap-1 border-transparent', TONES[tone])}>
      {tone === 'working' ? (
        <Loader2 className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
      ) : null}
      {label}
    </Badge>
  );
}

function FeedbackRow({ feedback }: { feedback: FeedbackSummaryDto }) {
  const { dateTime } = useFormatters();
  const author = feedback.author?.name ?? 'Deleted user';
  return (
    <li>
      <Link
        to={feedback.id}
        className="group flex items-start gap-3 rounded-xl border bg-card p-4 transition-colors hover:bg-accent/50 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <UserAvatar name={author} className="mt-0.5 size-8" />
        <div className="grid min-w-0 flex-1 gap-1.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-medium">{author}</span>
            <span className="text-xs text-muted-foreground">
              {PROJECT_ROLE_LABELS[feedback.authorRole]}
            </span>
            <span className="ml-auto">
              <FeedbackStatusBadge feedback={feedback} />
            </span>
          </div>
          {feedback.excerpt ? (
            <p className="line-clamp-2 text-sm wrap-break-word text-muted-foreground">
              {feedback.excerpt}
            </p>
          ) : null}
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {feedback.meeting ? (
              <span>
                {feedback.meeting.title} · {formatDateOnly(feedback.meeting.date)}
              </span>
            ) : null}
            {feedback.uploadCount ? (
              <span className="inline-flex items-center gap-1">
                <Images className="size-3.5" aria-hidden="true" />
                {feedback.uploadCount} {feedback.uploadCount === 1 ? 'screenshot' : 'screenshots'}
              </span>
            ) : null}
            <time dateTime={feedback.createdAt}>{dateTime(feedback.createdAt)}</time>
          </p>
        </div>
        <ChevronRight
          className="mt-1 size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
          aria-hidden="true"
        />
      </Link>
    </li>
  );
}

export function FeedbackPage() {
  const { project } = useProjectContext();
  usePageTitle(`Feedback · ${project.name}`);
  const navigate = useNavigate();
  const permissions = project.permissions as string[];
  const canSubmit = permissions.includes('feedback.submit');
  const canSee = FEEDBACK_PERMISSIONS.some((permission) => permissions.includes(permission));
  const list = useFeedbackList(project.id, canSee);

  if (!canSee) {
    return (
      <EmptyState
        icon={Lock}
        title="Feedback is for clients and leads"
        description="Requests reach the board once they are approved, and you’ll see them there."
      />
    );
  }

  return (
    <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      {canSubmit ? (
        <FeedbackComposer
          project={project}
          onSent={(id) => void navigate(`/app/projects/${project.id}/feedback/${id}`)}
        />
      ) : null}
      <section aria-labelledby="sent-feedback" className="grid gap-3">
        <h2 id="sent-feedback" className="text-lg font-semibold">
          {permissions.includes('feedback.viewAll') ? 'All feedback' : 'Sent feedback'}
        </h2>
        {list.isPending ? (
          <div className="grid gap-3" role="status" aria-label="Loading feedback">
            {[0, 1, 2].map((item) => (
              <Skeleton key={item} className="h-24 w-full rounded-xl" />
            ))}
          </div>
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : list.data.length === 0 ? (
          <EmptyState
            icon={MessageSquareText}
            title="No feedback yet"
            description={
              canSubmit
                ? 'Send your first notes or screenshots, and the drafts will show up here.'
                : 'Feedback from the client will show up here.'
            }
          />
        ) : (
          <ul className="grid gap-3">
            {list.data.map((feedback) => (
              <FeedbackRow key={feedback.id} feedback={feedback} />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
