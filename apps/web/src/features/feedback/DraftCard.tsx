import {
  REQUEST_PRIORITIES,
  REQUEST_PRIORITY_LABELS,
  REQUEST_TYPES,
  REQUEST_TYPE_LABELS,
  type FeedbackDraftDto,
  type RequestPriority,
  type RequestType,
} from '@teevrakarya/shared';
import { CircleCheck, CopyCheck, Loader2, RotateCcw, Trash2 } from 'lucide-react';
import { Link } from 'react-router';
import { DoneWhenEditor, DoneWhenList } from '@/components/common/DoneWhen';
import { Field } from '@/components/common/Field';
import { NativeSelect } from '@/components/common/NativeSelect';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { PriorityBadge, TypeBadge } from '@/features/requests/RequestBadges';
import type { DraftErrors, DraftValues } from './draft-values';

interface DraftCardProps {
  projectId: string;
  draft: FeedbackDraftDto;
  index: number;
  values: DraftValues;
  errors: DraftErrors;
  editable: boolean;
  setsPriority: boolean;
  busy: boolean;
  onChange: (values: DraftValues) => void;
  onCreate: () => void;
  onDiscard: (discarded: boolean) => void;
}

const boardLink = (projectId: string, key: string) =>
  `/app/projects/${projectId}/board?request=${encodeURIComponent(key)}`;

export function DraftCard({
  projectId,
  draft,
  index,
  values,
  errors,
  editable,
  setsPriority,
  busy,
  onChange,
  onCreate,
  onDiscard,
}: DraftCardProps) {
  const id = `draft-${draft.id}`;
  const set = <K extends keyof DraftValues>(key: K, value: DraftValues[K]) =>
    onChange({ ...values, [key]: value });

  if (draft.status === 'created') {
    return (
      <li className="flex flex-wrap items-center gap-3 rounded-xl border bg-success-soft/40 p-4">
        <CircleCheck className="size-5 text-success" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <p className="truncate font-medium">{draft.title}</p>
          <p className="text-sm text-muted-foreground">Created as {draft.requestKey}</p>
        </div>
        {draft.requestKey ? (
          <Button asChild size="sm" variant="outline">
            <Link to={boardLink(projectId, draft.requestKey)}>Open {draft.requestKey}</Link>
          </Button>
        ) : null}
      </li>
    );
  }

  if (draft.status === 'discarded') {
    return (
      <li className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed p-4">
        <p className="min-w-0 flex-1 truncate text-muted-foreground line-through">{draft.title}</p>
        {editable ? (
          <Button size="sm" variant="ghost" onClick={() => onDiscard(false)} disabled={busy}>
            <RotateCcw /> Restore
          </Button>
        ) : (
          <span className="text-sm text-muted-foreground">Discarded</span>
        )}
      </li>
    );
  }

  const duplicate = draft.duplicateOf ? (
    <p className="flex flex-wrap items-center gap-2 rounded-md bg-warning-soft px-3 py-2 text-sm">
      <CopyCheck className="size-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">
        Looks like <strong>{draft.duplicateOf.key}</strong>: {draft.duplicateOf.title}
      </span>
      <Link
        to={boardLink(projectId, draft.duplicateOf.key)}
        className="font-medium underline-offset-4 hover:underline"
      >
        Open {draft.duplicateOf.key}
      </Link>
    </p>
  ) : null;

  if (!editable) {
    return (
      <li className="grid gap-3 rounded-xl border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs text-muted-foreground">Draft {index + 1}</span>
          <TypeBadge type={draft.type} />
          <PriorityBadge priority={draft.priority} />
        </div>
        <p className="font-medium wrap-break-word">{draft.title}</p>
        {draft.description ? (
          <p className="text-sm wrap-break-word whitespace-pre-wrap text-muted-foreground">
            {draft.description}
          </p>
        ) : null}
        <DoneWhenList items={draft.doneWhen} />
        {duplicate}
      </li>
    );
  }

  return (
    <li className="rounded-xl border bg-card">
      <form
        className="grid gap-4 p-4 sm:p-5"
        aria-label={`Draft ${index + 1}`}
        onSubmit={(event) => {
          event.preventDefault();
          onCreate();
        }}
      >
        <p className="text-xs font-medium text-muted-foreground">Draft {index + 1}</p>
        {duplicate}
        <Field id={`${id}-title`} label="Title" error={errors.title}>
          {(control) => (
            <Input
              {...control}
              value={values.title}
              maxLength={140}
              onChange={(event) => set('title', event.target.value)}
            />
          )}
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field id={`${id}-type`} label="Type" className="content-start">
            {(control) => (
              <NativeSelect
                {...control}
                value={values.type}
                onChange={(event) => set('type', event.target.value as RequestType)}
              >
                {REQUEST_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {REQUEST_TYPE_LABELS[type]}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
          <Field
            className="content-start"
            id={`${id}-priority`}
            label={setsPriority ? 'Priority' : 'How urgent is it?'}
            description={setsPriority ? undefined : 'Your project manager sets the final priority.'}
          >
            {(control) => (
              <NativeSelect
                {...control}
                value={values.priority}
                onChange={(event) => set('priority', event.target.value as RequestPriority)}
              >
                {REQUEST_PRIORITIES.map((priority) => (
                  <option key={priority} value={priority}>
                    {REQUEST_PRIORITY_LABELS[priority]}
                  </option>
                ))}
              </NativeSelect>
            )}
          </Field>
        </div>
        <Field id={`${id}-description`} label="Details" optional error={errors.description}>
          {(control) => (
            <Textarea
              {...control}
              value={values.description}
              rows={3}
              maxLength={10_000}
              onChange={(event) => set('description', event.target.value)}
            />
          )}
        </Field>
        <DoneWhenEditor
          id={`${id}-done`}
          value={values.doneWhen}
          onChange={(next) => set('doneWhen', next)}
          error={errors.doneWhen}
        />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy}>
            {busy ? <Loader2 className="animate-spin" /> : null}
            Create request
          </Button>
          <Button type="button" variant="ghost" onClick={() => onDiscard(true)} disabled={busy}>
            <Trash2 /> Discard
          </Button>
        </div>
      </form>
    </li>
  );
}
