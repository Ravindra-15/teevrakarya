import {
  AI_PROVIDER_LABELS,
  MAX_QUESTION,
  REPORT_TITLES,
  whatsappShareUrl,
  type AiProviderName,
  type AssistantAnswerDto,
  type ReportKind,
} from '@teevrakarya/shared';
import {
  CalendarCheck,
  ClipboardCopy,
  Loader2,
  MessageCircleQuestion,
  Send,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import { useId, useState } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { EmptyState, ErrorState } from '@/components/common/States';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useProjectContext } from '@/features/projects/project-context';
import { useFormatters } from '@/hooks/use-formatters';
import { usePageTitle } from '@/hooks/use-page-title';
import { errorMessage } from '@/lib/errors';
import { useAnswers, useAsk, useClearAnswers, useReport } from './queries';
import { RichText } from './RichText';

const EXAMPLES = [
  'What is still open for the latest demo?',
  'Which urgent requests are in review?',
  'What did we finish this week?',
];

function providerText(answer: AssistantAnswerDto): string {
  if (answer.source === 'ai') {
    const name =
      answer.provider && answer.provider in AI_PROVIDER_LABELS
        ? AI_PROVIDER_LABELS[answer.provider as AiProviderName]
        : 'AI';
    return `Written by AI (${name})`;
  }
  if (answer.source === 'search') return 'Closest matches';
  return 'From the board';
}

function AnswerCard({ projectId, answer }: { projectId: string; answer: AssistantAnswerDto }) {
  const { dateTime } = useFormatters();
  const working = answer.status === 'queued' || answer.status === 'thinking';
  const isReport = answer.kind !== 'question';
  // Only keys the answer was allowed to cite become links.
  const links = new Map(
    answer.sources.map((source) => [
      source.key,
      `/app/projects/${projectId}/board?request=${encodeURIComponent(source.key)}`,
    ]),
  );

  async function copy() {
    if (!answer.answer) return;
    try {
      await navigator.clipboard.writeText(answer.answer);
      toast.success('Copied. Paste it into WhatsApp or anywhere else.');
    } catch {
      toast.error('Your browser blocked copying. Select the text and copy it instead.');
    }
  }

  return (
    <li className="grid gap-3 rounded-xl border bg-card p-4 sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="flex min-w-0 items-start gap-2 font-medium">
          {isReport ? (
            <CalendarCheck className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden="true" />
          ) : (
            <MessageCircleQuestion
              className="mt-0.5 size-4 shrink-0 text-primary"
              aria-hidden="true"
            />
          )}
          <span className="wrap-break-word">{answer.question}</span>
        </p>
        <time dateTime={answer.createdAt} className="text-xs text-muted-foreground">
          {dateTime(answer.createdAt)}
        </time>
      </div>

      {working ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden="true" />
          {isReport ? 'Putting your report together…' : 'Looking through the project…'}
        </p>
      ) : answer.status === 'failed' ? (
        <p className="text-sm text-destructive" role="alert">
          {answer.answer ?? 'The assistant could not answer. Please try again.'}
        </p>
      ) : (
        <>
          {answer.answer ? (
            isReport ? (
              <div
                role="group"
                aria-label="Message to share"
                className="rounded-lg border bg-muted/40 p-3 sm:p-4"
              >
                <RichText text={answer.answer} links={links} />
              </div>
            ) : (
              <RichText text={answer.answer} links={links} />
            )
          ) : null}
          {!isReport && answer.sources.length ? (
            <ul className="flex flex-wrap gap-1.5" aria-label="Requests this answer uses">
              {answer.sources.map((source) => (
                <li key={source.key}>
                  <Link
                    to={links.get(source.key) ?? ''}
                    className="inline-flex max-w-72 items-center gap-1.5 rounded-md border px-2 py-1 text-xs hover:bg-accent"
                    title={source.title}
                  >
                    <span className="font-mono">{source.key}</span>
                    <span className="truncate text-muted-foreground">{source.title}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Badge variant="outline" className="gap-1">
              {answer.source === 'ai' ? <Sparkles aria-hidden="true" /> : null}
              {providerText(answer)}
            </Badge>
            {isReport && answer.answer ? (
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => void copy()}>
                  <ClipboardCopy /> Copy
                </Button>
                <Button asChild size="sm">
                  <a
                    href={whatsappShareUrl(answer.answer)}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Share2 /> Share on WhatsApp
                  </a>
                </Button>
              </div>
            ) : null}
          </div>
        </>
      )}
    </li>
  );
}

export function AssistantPage() {
  const { project } = useProjectContext();
  usePageTitle(`Assistant · ${project.name}`);
  const formId = useId();
  const answers = useAnswers(project.id);
  const ask = useAsk(project.id);
  const report = useReport(project.id);
  const clear = useClearAnswers(project.id);
  const [question, setQuestion] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);

  async function submit(text = question) {
    const trimmed = text.trim();
    if (trimmed.length < 3) {
      setError('Type a question.');
      return;
    }
    setError(null);
    try {
      await ask.mutateAsync(trimmed);
      setQuestion('');
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  function makeReport(kind: ReportKind) {
    report.mutate(kind, { onError: (failure) => toast.error(errorMessage(failure)) });
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      {/* Phones: ask, then reports, then answers. Wide screens: reports beside both. */}
      <form
        className="grid gap-3 rounded-xl border bg-card p-4 sm:p-6 lg:col-start-1 lg:row-start-1"
        aria-labelledby={`${formId}-title`}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="grid gap-1">
          <h2 id={`${formId}-title`} className="text-lg font-semibold">
            Ask the project
          </h2>
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <ShieldCheck className="size-4 shrink-0 text-success" aria-hidden="true" />
            Answers use only what you can see in this project.
          </p>
        </div>
        <Label htmlFor={`${formId}-question`} className="sr-only">
          Your question
        </Label>
        <Textarea
          id={`${formId}-question`}
          value={question}
          onChange={(event) => {
            setQuestion(event.target.value);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) {
              event.preventDefault();
              void submit();
            }
          }}
          rows={3}
          maxLength={MAX_QUESTION}
          placeholder="For example: what is still open for the latest demo?"
          aria-invalid={Boolean(error)}
          aria-describedby={error ? `${formId}-error` : undefined}
        />
        {error ? (
          <p id={`${formId}-error`} className="text-sm font-medium text-destructive">
            {error}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ul className="flex flex-wrap gap-1.5" aria-label="Example questions">
            {EXAMPLES.map((example) => (
              <li key={example}>
                <button
                  type="button"
                  className="rounded-full border px-3 py-1 text-xs text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                  onClick={() => void submit(example)}
                  disabled={ask.isPending}
                >
                  {example}
                </button>
              </li>
            ))}
          </ul>
          <Button type="submit" disabled={ask.isPending}>
            {ask.isPending ? <Loader2 className="animate-spin" /> : <Send />}
            Ask
          </Button>
        </div>
      </form>

      <aside
        aria-labelledby="reports"
        className="grid gap-3 rounded-xl border bg-card p-4 sm:p-6 lg:sticky lg:top-6 lg:col-start-2 lg:row-span-2 lg:row-start-1"
      >
        <h2 id="reports" className="text-lg font-semibold">
          Daily reports
        </h2>
        <p className="text-sm text-muted-foreground">
          Short points, ready to paste into WhatsApp. Built for your role, in your timezone.
        </p>
        <Button
          variant="outline"
          className="justify-start"
          disabled={report.isPending}
          onClick={() => makeReport('priorities')}
        >
          <CalendarCheck /> {REPORT_TITLES.priorities}
        </Button>
        <Button
          variant="outline"
          className="justify-start"
          disabled={report.isPending}
          onClick={() => makeReport('progress')}
        >
          <TrendingUp /> {REPORT_TITLES.progress}
        </Button>
        <p className="text-xs text-muted-foreground">
          The report appears at the top of your answers.
        </p>
      </aside>

      <section aria-labelledby="answers" className="grid gap-3 lg:col-start-1 lg:row-start-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="answers" className="text-lg font-semibold">
            Your answers
          </h2>
          {answers.data?.length ? (
            <Button size="sm" variant="ghost" onClick={() => setClearing(true)}>
              <Trash2 /> Clear history
            </Button>
          ) : null}
        </div>
        {answers.isPending ? (
          <div className="grid gap-3" role="status" aria-label="Loading answers">
            <Skeleton className="h-28 w-full rounded-xl" />
            <Skeleton className="h-28 w-full rounded-xl" />
          </div>
        ) : answers.isError ? (
          <ErrorState error={answers.error} onRetry={() => void answers.refetch()} />
        ) : answers.data.length === 0 ? (
          <EmptyState
            icon={MessageCircleQuestion}
            title="No questions yet"
            description="Ask about progress, deadlines or what a meeting asked for. Only you see your answers; they are kept for 30 days."
          />
        ) : (
          <ul className="grid gap-3">
            {answers.data.map((answer) => (
              <AnswerCard key={answer.id} projectId={project.id} answer={answer} />
            ))}
          </ul>
        )}
      </section>

      <ConfirmDialog
        open={clearing}
        onOpenChange={setClearing}
        title="Clear your answers?"
        description="Your questions, answers and reports in this project are deleted. Nobody else’s are touched."
        confirmLabel="Clear history"
        destructive
        onConfirm={async () => {
          const result = await clear.mutateAsync();
          toast.success(
            `${result.deleted} ${result.deleted === 1 ? 'answer' : 'answers'} deleted.`,
          );
        }}
      />
    </div>
  );
}
