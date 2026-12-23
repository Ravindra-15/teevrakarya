import { MAX_DONE_WHEN, MAX_DONE_WHEN_ITEM } from '@teevrakarya/shared';
import { CircleCheck, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/** "Done when" checks: short lines anyone can verify. Empty lines are ignored on save. */
export function DoneWhenEditor({
  id,
  value,
  onChange,
  error,
}: {
  id: string;
  value: string[];
  onChange: (next: string[]) => void;
  error?: string;
}) {
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  return (
    <fieldset className="grid gap-2" aria-describedby={error ? errorId : hintId}>
      <legend className="mb-2 flex w-full items-baseline justify-between gap-2 text-sm font-medium">
        <span>Done when</span>
        <span className="text-xs font-normal text-muted-foreground">Optional</span>
      </legend>
      <p id={hintId} className="text-sm text-muted-foreground">
        Short checks anyone can verify, for example “The logo is visible on phones”.
      </p>
      {value.length ? (
        <ul className="grid gap-2">
          {value.map((item, index) => (
            <li key={index} className="flex items-center gap-2">
              <Input
                id={index === 0 ? id : undefined}
                aria-label={`Check ${index + 1}`}
                value={item}
                maxLength={MAX_DONE_WHEN_ITEM}
                onChange={(event) =>
                  onChange(value.map((entry, i) => (i === index ? event.target.value : entry)))
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Remove check ${index + 1}`}
                onClick={() => onChange(value.filter((_, i) => i !== index))}
              >
                <X />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {value.length < MAX_DONE_WHEN ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-fit"
          onClick={() => onChange([...value, ''])}
        >
          <Plus /> Add a check
        </Button>
      ) : null}
      {error ? (
        <p id={errorId} className="text-sm font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </fieldset>
  );
}

export function DoneWhenList({ items }: { items: string[] }) {
  if (items.length === 0) return null;
  return (
    <div className="grid gap-2">
      <h4 className="text-sm font-medium">Done when</h4>
      <ul className="grid gap-1.5">
        {items.map((item, index) => (
          <li key={index} className="flex gap-2 text-sm text-muted-foreground">
            <CircleCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
            <span className="wrap-break-word">{item}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
