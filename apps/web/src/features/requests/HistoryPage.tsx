import { History, Loader2 } from 'lucide-react';
import { EmptyState, ErrorState } from '@/components/common/States';
import { UserAvatar } from '@/components/common/UserAvatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { useProjectContext } from '@/features/projects/project-context';
import { useFormatters } from '@/hooks/use-formatters';
import { usePageTitle } from '@/hooks/use-page-title';
import { HISTORY_PERMISSIONS, HISTORY_SCOPE_TEXT, describeEvent } from './history-text';
import { useHistory } from './queries';

/** Change history, filtered by the server for this role (the same rules as the permission matrix). */
export function HistoryPage() {
  const { project } = useProjectContext();
  usePageTitle(`History · ${project.name}`);
  const { dateTime } = useFormatters();
  const allowed = HISTORY_PERMISSIONS.some((permission) =>
    project.permissions.includes(permission),
  );
  const history = useHistory(project.id, allowed);

  if (!allowed) {
    return (
      <EmptyState
        icon={History}
        title="History is not available for your role"
        description="Your project manager or client owner can see what changed."
      />
    );
  }

  const events = history.data?.pages.flatMap((page) => page.events) ?? [];
  const scope = history.data?.pages[0]?.scope;

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <History className="size-5" aria-hidden="true" /> Change history
        </CardTitle>
        <CardDescription>
          {scope ? HISTORY_SCOPE_TEXT[scope] : 'Every change is recorded and cannot be edited.'}{' '}
          Entries can never be edited or deleted.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {history.isPending ? (
          <div className="grid gap-3" role="status" aria-label="Loading history">
            {[0, 1, 2, 3].map((index) => (
              <Skeleton key={index} className="h-12 w-full" />
            ))}
          </div>
        ) : history.isError ? (
          <ErrorState error={history.error} onRetry={() => void history.refetch()} />
        ) : events.length === 0 ? (
          <EmptyState
            icon={History}
            title="Nothing here yet"
            description="Changes will show up as people work on the project."
          />
        ) : (
          <>
            <ol className="relative grid gap-4 border-l pl-6">
              {events.map((event) => (
                <li key={event.id} className="relative">
                  <span
                    className="absolute top-1.5 -left-[1.95rem] flex size-3 rounded-full border-2 border-background bg-primary"
                    aria-hidden="true"
                  />
                  <div className="flex items-start gap-3">
                    <UserAvatar name={event.actor?.name ?? 'System'} className="size-7" />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm">
                        <span className="font-medium">{event.actor?.name ?? 'System'}</span>{' '}
                        {describeEvent(event)}
                        {event.via === 'mcp' ? (
                          <Badge variant="outline" className="ml-2">
                            via MCP
                          </Badge>
                        ) : null}
                      </p>
                      <p className="text-xs text-muted-foreground">{dateTime(event.at)}</p>
                    </div>
                  </div>
                </li>
              ))}
            </ol>
            {history.hasNextPage ? (
              <div className="mt-6 flex justify-center">
                <Button
                  variant="outline"
                  onClick={() => void history.fetchNextPage()}
                  disabled={history.isFetchingNextPage}
                >
                  {history.isFetchingNextPage ? <Loader2 className="animate-spin" /> : null}
                  Show older changes
                </Button>
              </div>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}
