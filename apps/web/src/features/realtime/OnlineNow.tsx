import type { PersonRef } from '@teevrakarya/shared';
import { UserAvatar } from '@/components/common/UserAvatar';

/** Other people looking at this project right now. */
export function OnlineNow({ people }: { people: PersonRef[] }) {
  if (people.length === 0) return null;
  const shown = people.slice(0, 4);
  const names = people.map((person) => person.name).join(', ');
  return (
    <div
      className="flex items-center gap-2 text-sm text-muted-foreground"
      title={`Here now: ${names}`}
    >
      <span className="flex -space-x-2" aria-hidden="true">
        {shown.map((person) => (
          <span key={person.id} className="relative">
            <UserAvatar name={person.name} className="size-7 ring-2 ring-background" />
            <span className="absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full bg-success ring-2 ring-background" />
          </span>
        ))}
      </span>
      <span>
        {people.length === 1
          ? `${people[0]?.name ?? 'Someone'} is here`
          : `${people.length} people here`}
        <span className="sr-only">: {names}</span>
      </span>
    </div>
  );
}
