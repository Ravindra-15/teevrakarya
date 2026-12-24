import { Compass } from 'lucide-react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';

export function NotFoundContent({ message }: { message?: string }) {
  return (
    <div className="flex flex-col items-center gap-6 text-center">
      <Compass className="size-12 text-muted-foreground" aria-hidden="true" />
      <h1 className="text-3xl font-semibold tracking-tight">
        {message ?? 'We couldn’t find that page'}
      </h1>
      <p className="text-muted-foreground">
        The link may be old, or you may not have access to it.
      </p>
      <Button asChild>
        <Link to="/">Go home</Link>
      </Button>
    </div>
  );
}
