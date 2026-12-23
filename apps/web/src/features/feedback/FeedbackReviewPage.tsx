import { PROJECT_ROLE_LABELS, formatDateOnly, type FeedbackDto } from '@teevrakarya/shared';
import { ArrowLeft, Ban, Info, Loader2, MessageSquareOff, ShieldCheck, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState, ErrorState } from '@/components/common/States';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useProjectContext } from '@/features/projects/project-context';
import { useFormatters } from '@/hooks/use-formatters';
import { usePageTitle } from '@/hooks/use-page-title';
import { errorMessage, isApiError } from '@/lib/errors';
import { DraftCard } from './DraftCard';
import {
  draftInput,
  validateDraft,
  valuesFromDraft,
  type DraftErrors,
  type DraftValues,
} from './draft-values';
import { FeedbackStatusBadge } from './FeedbackPage';
import { sourceText } from './feedback-text';
import {
  useCreateFromDraft,
  useDeleteFeedback,
  useFeedback,
  useSetDraftDiscarded,
} from './queries';
import { ScreenshotGallery } from './ScreenshotGallery';

function Working({ feedback }: { feedback: FeedbackDto }) {
  return (
    <div
      className="flex items-start gap-3 rounded-xl border bg-info-soft/50 p-4"
      role="status"
      aria-live="polite"
    >
      <Loader2
        className="mt-0.5 size-5 animate-spin motion-reduce:animate-none"
        aria-hidden="true"
      />
      <div className="grid gap-1">
        <p className="font-medium">Reading your feedback…</p>
        <p className="text-sm text-muted-foreground">
          {feedback.uploads.length
            ? 'Reading the text in your screenshots, then splitting everything into draft requests.'
            : 'Splitting your notes into draft requests.'}{' '}
          This usually takes a few seconds. You can leave this page; we’ll notify you.
        </p>
      </div>
    </div>
  );
}

function Drafts({ projectId, feedback }: { projectId: string; feedback: FeedbackDto }) {
  const create = useCreateFromDraft(projectId, feedback.id);
  const discard = useSetDraftDiscarded(projectId, feedback.id);
  const [edits, setEdits] = useState<Record<string, DraftValues>>({});
  const [errors, setErrors] = useState<Record<string, DraftErrors>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [bulk, setBulk] = useState(false);
  const pending = feedback.drafts.filter((draft) => draft.status === 'pending');
  const valuesOf = (id: string) => {
    const draft = feedback.drafts.find((item) => item.id === id);
    return edits[id] ?? (draft ? valuesFromDraft(draft) : null);
  };

  /** Creates one draft; returns false (and shows why) when it could not. */
  async function createOne(id: string): Promise<boolean> {
    const values = valuesOf(id);
    if (!values) return false;
    const problems = validateDraft(values);
    setErrors((current) => ({ ...current, [id]: problems }));
    if (Object.keys(problems).length) {
      document.getElementById(`draft-${id}-title`)?.focus();
      return false;
    }
    setBusyId(id);
    try {
      const { request } = await create.mutateAsync({ draftId: id, input: draftInput(values) });
      toast.success(`${request.key} created.`, {
        description: request.needsConfirmation
          ? 'It now waits for the client owner to confirm it.'
          : 'The project manager will review it.',
      });
      return true;
    } catch (error) {
      toast.error(errorMessage(error));
      return false;
    } finally {
      setBusyId(null);
    }
  }

  async function createAll() {
    setBulk(true);
    let created = 0;
    for (const draft of pending) {
      if (!(await createOne(draft.id))) break;
      created += 1;
    }
    setBulk(false);
    if (created > 1) toast.success(`${created} requests created.`);
  }

  if (feedback.drafts.length === 0) return null;
  const editable = feedback.can.convert;

  return (
    <section aria-labelledby="drafts" className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="drafts" className="text-lg font-semibold">
          Drafts{' '}
          <span className="text-sm font-normal text-muted-foreground">
            {pending.length} of {feedback.drafts.length} to check
          </span>
        </h2>
        {editable && pending.length > 1 ? (
          <Button
            variant="outline"
            onClick={() => void createAll()}
            disabled={bulk || Boolean(busyId)}
          >
            {bulk ? <Loader2 className="animate-spin" /> : null}
            Create all {pending.length}
          </Button>
        ) : null}
      </div>
      <ol className="grid gap-3">
        {feedback.drafts.map((draft, index) => (
          <DraftCard
            key={draft.id}
            projectId={projectId}
            draft={draft}
            index={index}
            values={edits[draft.id] ?? valuesFromDraft(draft)}
            errors={errors[draft.id] ?? {}}
            editable={editable}
            setsPriority={feedback.can.setPriority}
            busy={busyId === draft.id || (bulk && busyId !== null) || discard.isPending}
            onChange={(values) => setEdits((current) => ({ ...current, [draft.id]: values }))}
            onCreate={() => void createOne(draft.id)}
            onDiscard={(discarded) =>
              discard.mutate(
                { draftId: draft.id, discarded },
                { onError: (error) => toast.error(errorMessage(error)) },
              )
            }
          />
        ))}
      </ol>
    </section>
  );
}

export function FeedbackReviewPage() {
  const { project } = useProjectContext();
  const { feedbackId = '' } = useParams();
  const navigate = useNavigate();
  const { dateTime } = useFormatters();
  const query = useFeedback(project.id, feedbackId);
  const remove = useDeleteFeedback(project.id);
  const [deleting, setDeleting] = useState(false);
  usePageTitle(`Feedback · ${project.name}`);

  const back = (
    <Link
      to={`/app/projects/${project.id}/feedback`}
      className="inline-flex w-fit items-center gap-1.5 rounded-md text-sm text-muted-foreground hover:text-foreground"
    >
      <ArrowLeft className="size-4" aria-hidden="true" /> All feedback
    </Link>
  );

  if (query.isPending) {
    return (
      <div className="grid gap-4" role="status" aria-label="Loading feedback">
        <Skeleton className="h-5 w-28" />
        <Skeleton className="h-8 w-72" />
        <Skeleton className="h-40 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }
  if (query.isError) {
    return (
      <div className="grid gap-4">
        {back}
        {isApiError(query.error, 'NOT_FOUND') ? (
          <EmptyState
            icon={MessageSquareOff}
            title="Feedback not found"
            description="It may have been deleted, or it was sent by someone else."
          />
        ) : (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        )}
      </div>
    );
  }

  const feedback = query.data;
  const author = feedback.author?.name ?? 'Deleted user';
  const working = feedback.status === 'queued' || feedback.status === 'processing';

  return (
    <div className="grid gap-6">
      <div className="grid gap-3">
        {back}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="grid gap-1">
            <h2 className="text-xl font-semibold tracking-tight">Feedback from {author}</h2>
            <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
              <span>{PROJECT_ROLE_LABELS[feedback.authorRole]}</span>
              <time dateTime={feedback.createdAt}>{dateTime(feedback.createdAt)}</time>
              {feedback.meeting ? (
                <span>
                  {feedback.meeting.title} · {formatDateOnly(feedback.meeting.date)}
                </span>
              ) : null}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <FeedbackStatusBadge feedback={feedback} />
            {feedback.can.delete ? (
              <Button variant="ghost" size="sm" onClick={() => setDeleting(true)}>
                <Trash2 /> Delete
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {working ? <Working feedback={feedback} /> : null}
      {feedback.status === 'failed' ? (
        <p
          className="flex gap-2 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive"
          role="alert"
        >
          <Ban className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          We couldn’t read this feedback. Please send it again, or add requests by hand on the
          board.
        </p>
      ) : null}
      {feedback.status === 'cancelled' ? (
        <p className="flex gap-2 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
          <Ban className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          This feedback was not processed because its author no longer has access to the project.
        </p>
      ) : null}
      {feedback.status === 'ready' ? (
        <p className="flex gap-2 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {sourceText(feedback)}
        </p>
      ) : null}
      {feedback.redactions > 0 ? (
        <p className="flex gap-2 rounded-md bg-success-soft/60 px-3 py-2 text-sm">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
          We removed{' '}
          {feedback.redactions === 1
            ? 'one card, account or IFSC number'
            : `${feedback.redactions} card, account or IFSC numbers`}{' '}
          from the notes. Teevrakarya never stores financial details.
        </p>
      ) : null}

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="order-2 grid gap-6 lg:order-1">
          <Drafts projectId={project.id} feedback={feedback} />
        </div>
        <div className="order-1 grid gap-6 lg:order-2">
          {feedback.notes ? (
            <section aria-labelledby="notes" className="grid gap-2">
              <h2 id="notes" className="text-lg font-semibold">
                Notes
              </h2>
              <p className="max-h-80 overflow-y-auto rounded-xl border bg-card p-4 text-sm wrap-break-word whitespace-pre-wrap">
                {feedback.notes}
              </p>
            </section>
          ) : null}
          <ScreenshotGallery projectId={project.id} feedback={feedback} />
        </div>
      </div>

      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this feedback?"
        description="The notes, drafts and screenshots are deleted for good. Requests already created from it stay on the board."
        confirmLabel="Delete feedback"
        destructive
        onConfirm={async () => {
          await remove.mutateAsync(feedback.id);
          toast.success('Feedback deleted.');
          void navigate(`/app/projects/${project.id}/feedback`);
        }}
      />
    </div>
  );
}
