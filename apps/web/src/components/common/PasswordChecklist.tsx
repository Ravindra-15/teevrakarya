import { checkPassword } from '@teevrakarya/shared';
import { Check, Circle } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Live checklist of the password rules (the same rules the server enforces). */
export function PasswordChecklist({ password, id }: { password: string; id?: string }) {
  const rules = checkPassword(password);
  return (
    <ul id={id} className="grid gap-1 text-sm sm:grid-cols-2" aria-label="Password requirements">
      {rules.map((rule) => (
        <li
          key={rule.id}
          className={cn(
            'flex items-center gap-2',
            rule.ok ? 'text-success' : 'text-muted-foreground',
          )}
        >
          {rule.ok ? (
            <Check className="size-4" aria-hidden="true" />
          ) : (
            <Circle className="size-3.5" aria-hidden="true" />
          )}
          <span>
            {rule.label}
            <span className="sr-only">{rule.ok ? ' (done)' : ' (missing)'}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}
