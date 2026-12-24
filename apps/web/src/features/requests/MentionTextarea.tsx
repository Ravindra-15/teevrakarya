import type { PersonRef } from '@teevrakarya/shared';
import { useId, useRef, useState, type ComponentProps } from 'react';
import { UserAvatar } from '@/components/common/UserAvatar';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { activeMention, insertMention, type MentionQuery } from './mention-utils';

export interface MentionCandidate extends PersonRef {
  /** Shown next to the name, e.g. the person's role. */
  detail: string;
}

/**
 * A textarea that suggests people when you type "@". Arrow keys move, Enter or Tab picks, Esc
 * closes. Only people who can read this comment are offered; the server checks again.
 */
export function MentionTextarea({
  value,
  onValueChange,
  candidates,
  onMention,
  onKeyDown,
  ...props
}: Omit<ComponentProps<typeof Textarea>, 'value' | 'onChange'> & {
  value: string;
  onValueChange: (value: string) => void;
  candidates: readonly MentionCandidate[];
  onMention: (person: PersonRef) => void;
}) {
  const listId = useId();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [mention, setMention] = useState<MentionQuery | null>(null);
  const [active, setActive] = useState(0);

  const matches = mention
    ? candidates
        .filter((person) => person.name.toLowerCase().includes(mention.query.toLowerCase()))
        .slice(0, 6)
    : [];
  const open = mention !== null && matches.length > 0;

  function track(text: string, caret: number | null) {
    const next = caret === null ? null : activeMention(text, caret);
    setMention(next);
    setActive(0);
  }

  function pick(person: MentionCandidate) {
    const textarea = ref.current;
    if (!mention || !textarea) return;
    const result = insertMention(value, mention, person.name, textarea.selectionStart);
    onValueChange(result.text);
    onMention(person);
    setMention(null);
    requestAnimationFrame(() => {
      textarea.focus();
      textarea.setSelectionRange(result.caret, result.caret);
    });
  }

  return (
    <div className="relative">
      <Textarea
        {...props}
        ref={ref}
        value={value}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        onChange={(event) => {
          onValueChange(event.target.value);
          track(event.target.value, event.target.selectionStart);
        }}
        onClick={(event) => track(value, event.currentTarget.selectionStart)}
        onBlur={() => setMention(null)}
        onKeyDown={(event) => {
          if (open) {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault();
              const step = event.key === 'ArrowDown' ? 1 : -1;
              setActive((index) => (index + step + matches.length) % matches.length);
              return;
            }
            if (event.key === 'Enter' || event.key === 'Tab') {
              const person = matches[active];
              if (person) {
                event.preventDefault();
                pick(person);
                return;
              }
            }
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              setMention(null);
              return;
            }
          }
          onKeyDown?.(event);
        }}
      />
      {open ? (
        <ul
          id={listId}
          role="listbox"
          aria-label="People to mention"
          className="absolute inset-x-0 top-full z-20 mt-1 max-h-60 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-md"
        >
          {matches.map((person, index) => (
            <li
              key={person.id}
              id={`${listId}-${index}`}
              role="option"
              aria-selected={index === active}
              className={cn(
                'flex cursor-pointer items-center gap-2 rounded-sm px-2 py-1.5 text-sm',
                index === active && 'bg-accent text-accent-foreground',
              )}
              // Keep focus in the textarea while picking with the mouse.
              onMouseDown={(event) => {
                event.preventDefault();
                pick(person);
              }}
              onMouseEnter={() => setActive(index)}
            >
              <UserAvatar name={person.name} className="size-6" />
              <span className="font-medium">{person.name}</span>
              <span className="ml-auto text-xs text-muted-foreground">{person.detail}</span>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
