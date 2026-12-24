import { isRouteErrorResponse, useRouteError } from 'react-router';
import { NotFoundContent } from './NotFoundContent';
import { TextPage } from './PublicLayout';

/**
 * Shown if a page crashes. No technical details reach the screen. Loaded with the app (not
 * lazily), so it works even when a page's own code failed to load.
 */
export function RouteErrorPage() {
  const error = useRouteError();
  const notFound = isRouteErrorResponse(error) && error.status === 404;
  return (
    <TextPage>
      <NotFoundContent message={notFound ? undefined : 'Something went wrong on this page'} />
    </TextPage>
  );
}
