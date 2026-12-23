import { initials } from '@teevrakarya/shared';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { cn } from '@/lib/utils';

const TONES = [
  'bg-accent text-accent-foreground',
  'bg-info-soft text-foreground',
  'bg-success-soft text-foreground',
  'bg-warning-soft text-foreground',
  'bg-secondary text-secondary-foreground',
];

function toneFor(name: string): string {
  let hash = 0;
  for (const char of name) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return TONES[hash % TONES.length] ?? TONES[0] ?? '';
}

export function UserAvatar({ name, className }: { name: string; className?: string }) {
  return (
    <Avatar className={cn('size-9', className)}>
      <AvatarFallback className={cn('text-xs font-semibold', toneFor(name))}>
        {initials(name)}
      </AvatarFallback>
    </Avatar>
  );
}
