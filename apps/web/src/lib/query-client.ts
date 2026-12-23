import { QueryClient } from '@tanstack/react-query';
import { ApiError } from './api';

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 30_000,
        // Retry only network and server errors; a 403/404 will not change on retry.
        retry: (failureCount, error) =>
          error instanceof ApiError && error.status > 0 && error.status < 500
            ? false
            : failureCount < 2,
      },
      mutations: { retry: false },
    },
  });
}
