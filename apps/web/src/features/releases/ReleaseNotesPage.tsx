import { zodResolver } from '@hookform/resolvers/zod';
import {
  RELEASE_TYPE_LABELS,
  createReleaseNoteSchema,
  formatDateOnly,
  releaseIntroSchema,
  releaseLineSchema,
  releaseNoteText,
  releaseTitleSchema,
  todayInTimeZone,
  whatsappShareUrl,
  type ReleaseNoteDto,
  type RequestType,
} from '@teevrakarya/shared';
import { ClipboardCopy, Loader2, Megaphone, Send, Share2, Sparkles, Trash2, X } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { useFieldArray, useForm } from 'react-hook-form';
import { Link, useSearchParams } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Field } from '@/components/common/Field';
import { EmptyState, ErrorState } from '@/components/common/States';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useProjectContext } from '@/features/projects/project-context';
import { useFormatters } from '@/hooks/use-formatters';
import { usePageTitle } from '@/hooks/use-page-title';
import { applyFieldErrors, errorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';
import {
  useCreateReleaseNote,
  useDeleteReleaseNote,
  useReleaseAction,
  useReleaseNotes,
  useUpdateReleaseNote,
} from '../portal/queries';

const TYPE_ORDER: RequestType[] = ['feature', 'change', 'bug'];

function TypeTag({ type }: { type: RequestType }) {
  return (
    <Badge variant="outline" className="w-20 justify-center">
      {RELEASE_TYPE_LABELS[type]}
    </Badge>
  );
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success('Copied. Paste it into WhatsApp, email or anywhere else.');
  } catch {
    toast.error('Your browser blocked copying. Select the text and copy it instead.');
  }
}

function PublishedNote({ note, highlighted }: { note: ReleaseNoteDto; highlighted: boolean }) {
  const { date } = useFormatters();
  const text = releaseNoteText(note);
  return (
    <article
      id={`note-${note.id}`}
      aria-labelledby={`note-${note.id}-title`}
      className={cn(
        'grid gap-4 rounded-xl border bg-card p-4 sm:p-6',
        highlighted && 'ring-2 ring-primary/40',
      )}
    >
      <header className="grid gap-1">
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Megaphone className="size-3.5" aria-hidden="true" />
          Published {note.publishedAt ? date(note.publishedAt) : ''} · covers{' '}
          {formatDateOnly(note.from)} – {formatDateOnly(note.to)}
        </p>
        <h2 id={`note-${note.id}-title`} className="text-lg font-semibold">
          {note.title}
        </h2>
        {note.intro ? <p className="text-sm text-muted-foreground">{note.intro}</p> : null}
      </header>
      {TYPE_ORDER.map((type) => {
        const items = note.items.filter((item) => item.type === type);
        if (items.length === 0) return null;
        return (
          <section key={type} className="grid gap-2" aria-label={RELEASE_TYPE_LABELS[type]}>
            <h3 className="text-sm font-semibold">{RELEASE_TYPE_LABELS[type]}</h3>
            <ul className="grid gap-1.5">
              {items.map((item) => (
                <li key={item.key} className="flex items-baseline gap-2 text-sm">
                  <span aria-hidden="true">•</span>
                  <span className="flex-1">{item.line}</span>
                  <Link
                    to={`../board?request=${encodeURIComponent(item.key)}`}
                    relative="path"
                    className="font-mono text-xs text-muted-foreground hover:text-foreground hover:underline"
                  >
                    {item.key}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        );
      })}
      <footer className="flex flex-wrap items-center justify-end gap-2">
        <Button size="sm" variant="outline" onClick={() => void copyText(text)}>
          <ClipboardCopy /> Copy
        </Button>
        <Button asChild size="sm">
          <a href={whatsappShareUrl(text)} target="_blank" rel="noopener noreferrer">
            <Share2 /> Share on WhatsApp
          </a>
        </Button>
      </footer>
    </article>
  );
}

const editSchema = z.object({
  title: releaseTitleSchema,
  intro: releaseIntroSchema,
  items: z
    .array(z.object({ key: z.string(), type: z.string(), line: releaseLineSchema }))
    .min(1, { error: 'Keep at least one change, or delete the draft' }),
});
type EditValues = z.infer<typeof editSchema>;

/** A project manager's draft: reword, remove lines, polish with AI, publish. */
function DraftEditor({ projectId, note }: { projectId: string; note: ReleaseNoteDto }) {
  const formId = useId();
  const update = useUpdateReleaseNote(projectId);
  const polish = useReleaseAction(projectId, 'polish');
  const publish = useReleaseAction(projectId, 'publish');
  const remove = useDeleteReleaseNote(projectId);
  const [publishing, setPublishing] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const {
    register,
    control,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isDirty, isSubmitting },
  } = useForm<EditValues>({
    resolver: zodResolver(editSchema),
    defaultValues: { title: note.title, intro: note.intro, items: note.items },
  });
  const { fields, remove: removeLine } = useFieldArray({ control, name: 'items' });

  // New server text (AI wording, someone else's save) replaces the form unless you are typing.
  useEffect(() => {
    if (!isDirty) reset({ title: note.title, intro: note.intro, items: note.items });
  }, [note.version, note.title, note.intro, note.items, isDirty, reset]);

  const save = handleSubmit(async (values) => {
    try {
      await update.mutateAsync({
        id: note.id,
        version: note.version,
        title: values.title,
        intro: values.intro,
        items: values.items.map((item) => ({ key: item.key, line: item.line })),
      });
      reset(values);
      toast.success('Draft saved.');
    } catch (error) {
      if (!applyFieldErrors(error, setError, ['title', 'intro'])) toast.error(errorMessage(error));
    }
  });

  const busy = note.polishing || isSubmitting || polish.isPending || publish.isPending;

  return (
    <article
      aria-labelledby={`${formId}-heading`}
      className="grid gap-5 rounded-xl border border-dashed bg-card p-4 sm:p-6"
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="grid gap-1">
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Badge variant="secondary">Draft · only project managers see it</Badge>
            {formatDateOnly(note.from)} – {formatDateOnly(note.to)}
            {note.source === 'ai' ? (
              <span className="flex items-center gap-1">
                <Sparkles className="size-3" aria-hidden="true" /> Wording polished by AI
              </span>
            ) : null}
          </p>
          <h2 id={`${formId}-heading`} className="sr-only">
            Draft: {note.title}
          </h2>
        </div>
        <Button size="sm" variant="ghost" onClick={() => setDeleting(true)} disabled={busy}>
          <Trash2 /> Delete draft
        </Button>
      </header>

      {note.polishing ? (
        <p className="flex items-center gap-2 rounded-md bg-muted px-3 py-2 text-sm" role="status">
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          The AI is polishing the wording. The facts stay the same.
        </p>
      ) : note.polishError ? (
        <p className="rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground" role="status">
          {note.polishError}
        </p>
      ) : null}

      <form id={formId} noValidate className="grid gap-4" onSubmit={(event) => void save(event)}>
        <Field id={`${formId}-title`} label="Title" error={errors.title?.message}>
          {(field) => <Input {...field} {...register('title')} disabled={busy} />}
        </Field>
        <Field
          id={`${formId}-intro`}
          label="Intro"
          optional
          error={errors.intro?.message}
          description="One or two friendly sentences for the client."
        >
          {(field) => <Textarea rows={2} {...field} {...register('intro')} disabled={busy} />}
        </Field>
        <fieldset className="grid gap-2">
          <legend className="mb-2 text-sm font-medium">
            Changes ({fields.length}). Reword them for the client, or remove what should not be
            shared.
          </legend>
          {fields.map((item, index) => {
            const error = errors.items?.[index]?.line?.message;
            return (
              <div key={item.id} className="grid gap-1">
                <div className="flex items-center gap-2">
                  <TypeTag type={item.type as RequestType} />
                  <span className="w-14 shrink-0 font-mono text-xs text-muted-foreground">
                    {item.key}
                  </span>
                  <Input
                    {...register(`items.${index}.line`)}
                    aria-label={`Line for ${item.key}`}
                    aria-invalid={Boolean(error)}
                    disabled={busy}
                  />
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    aria-label={`Remove ${item.key}`}
                    disabled={busy || fields.length === 1}
                    onClick={() => removeLine(index)}
                  >
                    <X />
                  </Button>
                </div>
                {error ? (
                  <p className="pl-36 text-xs font-medium text-destructive">{error}</p>
                ) : null}
              </div>
            );
          })}
          {(errors.items?.root?.message ?? errors.items?.message) ? (
            <p className="text-sm font-medium text-destructive">
              {errors.items.root?.message ?? errors.items.message}
            </p>
          ) : null}
        </fieldset>
      </form>

      <footer className="flex flex-wrap items-center justify-between gap-2">
        <Button
          variant="outline"
          disabled={busy || isDirty}
          title={isDirty ? 'Save your changes first' : undefined}
          onClick={() =>
            polish.mutate(
              { id: note.id, version: note.version },
              { onError: (error) => toast.error(errorMessage(error)) },
            )
          }
        >
          <Sparkles /> Polish wording with AI
        </Button>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" form={formId} variant="outline" disabled={busy || !isDirty}>
            {isSubmitting ? <Loader2 className="animate-spin" /> : null}
            Save draft
          </Button>
          <Button disabled={busy || isDirty} onClick={() => setPublishing(true)}>
            <Send /> Publish
          </Button>
        </div>
      </footer>

      <ConfirmDialog
        open={publishing}
        onOpenChange={setPublishing}
        title="Publish these release notes?"
        description="Everyone in the project can read them, the client included, and they are notified. Published notes can’t be changed."
        confirmLabel="Publish"
        onConfirm={async () => {
          await publish.mutateAsync({ id: note.id, version: note.version });
          toast.success('Published. Everyone in the project can read them now.');
        }}
      />
      <ConfirmDialog
        open={deleting}
        onOpenChange={setDeleting}
        title="Delete this draft?"
        description="Nobody else has seen it. You can build a new one any time."
        confirmLabel="Delete draft"
        destructive
        onConfirm={async () => {
          await remove.mutateAsync(note.id);
          toast.success('Draft deleted.');
        }}
      />
    </article>
  );
}

/** Builds a draft from the requests finished in a period. */
function NewDraftForm({ projectId, lastTo }: { projectId: string; lastTo: string | null }) {
  const formId = useId();
  const { timeZone } = useFormatters();
  const create = useCreateReleaseNote(projectId);
  const today = todayInTimeZone(timeZone);
  const start = lastTo && lastTo < today ? addDays(lastTo, 1) : addDays(today, -13);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<z.input<typeof createReleaseNoteSchema>>({
    resolver: zodResolver(createReleaseNoteSchema),
    defaultValues: { from: start, to: today },
  });

  const submit = handleSubmit(async (values) => {
    try {
      await create.mutateAsync(values);
      toast.success('Draft ready. Check the wording, then publish it.');
    } catch (error) {
      if (!applyFieldErrors(error, setError, ['from', 'to'])) toast.error(errorMessage(error));
    }
  });

  return (
    <form
      noValidate
      onSubmit={(event) => void submit(event)}
      aria-labelledby={`${formId}-title`}
      className="grid gap-4 rounded-xl border bg-card p-4 sm:p-6"
    >
      <div className="grid gap-1">
        <h2 id={`${formId}-title`} className="font-semibold">
          New release notes
        </h2>
        <p className="text-sm text-muted-foreground">
          Built from client requests finished in these dates. Internal tasks, code and money are
          never included.
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-[1fr_1fr_auto] sm:items-start">
        <Field id={`${formId}-from`} label="From" error={errors.from?.message}>
          {(field) => <Input type="date" max={today} {...field} {...register('from')} />}
        </Field>
        <Field id={`${formId}-to`} label="To" error={errors.to?.message}>
          {(field) => <Input type="date" max={today} {...field} {...register('to')} />}
        </Field>
        <Button type="submit" className="sm:mt-6" disabled={isSubmitting}>
          {isSubmitting ? <Loader2 className="animate-spin" /> : <Megaphone />}
          Build draft
        </Button>
      </div>
    </form>
  );
}

/** Calendar arithmetic on YYYY-MM-DD dates. */
function addDays(date: string, days: number): string {
  return new Date(Date.parse(`${date}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function ReleaseNotesPage() {
  const { project } = useProjectContext();
  usePageTitle(`Release notes · ${project.name}`);
  const notes = useReleaseNotes(project.id);
  const [params] = useSearchParams();
  const focus = params.get('note');
  const manager = project.permissions.includes('release.manage');

  useEffect(() => {
    if (!focus || !notes.data) return;
    document.getElementById(`note-${focus}`)?.scrollIntoView({ block: 'start' });
  }, [focus, notes.data]);

  const drafts = notes.data?.filter((note) => note.status === 'draft') ?? [];
  const published = notes.data?.filter((note) => note.status === 'published') ?? [];

  return (
    <div className="grid max-w-4xl gap-6">
      {manager ? <NewDraftForm projectId={project.id} lastTo={published[0]?.to ?? null} /> : null}
      {notes.isPending ? (
        <div className="grid gap-4" role="status" aria-label="Loading release notes">
          <Skeleton className="h-48 w-full rounded-xl" />
          <Skeleton className="h-48 w-full rounded-xl" />
        </div>
      ) : notes.isError ? (
        <ErrorState error={notes.error} onRetry={() => void notes.refetch()} />
      ) : drafts.length + published.length === 0 ? (
        <EmptyState
          icon={Megaphone}
          title="No release notes yet"
          description={
            manager
              ? 'Build a draft from finished work above. Clients see notes only after you publish them.'
              : 'Your project manager publishes short notes here about what changed.'
          }
        />
      ) : (
        <>
          {drafts.map((note) => (
            <DraftEditor key={note.id} projectId={project.id} note={note} />
          ))}
          {published.map((note) => (
            <PublishedNote key={note.id} note={note} highlighted={note.id === focus} />
          ))}
        </>
      )}
    </div>
  );
}
