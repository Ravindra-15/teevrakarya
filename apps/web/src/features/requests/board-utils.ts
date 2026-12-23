import {
  REQUEST_STATUSES,
  type RequestDto,
  type RequestStatus,
  type RequestType,
} from '@teevrakarya/shared';

export type Columns = Record<RequestStatus, RequestDto[]>;

/** Cards per column, in their saved order. */
export function groupByStatus(requests: RequestDto[]): Columns {
  const columns = Object.fromEntries(
    REQUEST_STATUSES.map((status) => [status, [] as RequestDto[]]),
  ) as Columns;
  for (const request of requests) columns[request.status].push(request);
  for (const status of REQUEST_STATUSES) columns[status].sort((a, b) => a.rank - b.rank);
  return columns;
}

const GAP = 1024;

/** A rank that sorts between two neighbours (either may be missing at the ends of a column). */
export function rankBetween(before?: number, after?: number): number {
  if (before === undefined && after === undefined) return 0;
  if (before === undefined) return (after ?? 0) - GAP;
  if (after === undefined) return before + GAP;
  return (before + after) / 2;
}

/** The rank for placing a card at `index` in a column that does not contain it. */
export function rankAt(column: RequestDto[], index: number): number {
  return rankBetween(column[index - 1]?.rank, column[index]?.rank);
}

export interface RequestFilters {
  search: string;
  type: RequestType | 'all';
  /** A user id, "unassigned" or "all". */
  assignee: string;
  /** A meeting id, "none" or "all". */
  meeting: string;
}

export const EMPTY_FILTERS: RequestFilters = {
  search: '',
  type: 'all',
  assignee: 'all',
  meeting: 'all',
};

export function filterRequests(requests: RequestDto[], filters: RequestFilters): RequestDto[] {
  const search = filters.search.trim().toLowerCase();
  return requests.filter((request) => {
    if (search && !`${request.key} ${request.title}`.toLowerCase().includes(search)) return false;
    if (filters.type !== 'all' && request.type !== filters.type) return false;
    if (filters.assignee === 'unassigned' && request.assignees.length > 0) return false;
    if (
      filters.assignee !== 'all' &&
      filters.assignee !== 'unassigned' &&
      !request.assignees.some((person) => person.id === filters.assignee)
    ) {
      return false;
    }
    if (filters.meeting === 'none' && request.meeting) return false;
    if (
      filters.meeting !== 'all' &&
      filters.meeting !== 'none' &&
      request.meeting?.id !== filters.meeting
    ) {
      return false;
    }
    return true;
  });
}

export function hasActiveFilters(filters: RequestFilters): boolean {
  return (
    filters.search.trim() !== '' ||
    filters.type !== 'all' ||
    filters.assignee !== 'all' ||
    filters.meeting !== 'all'
  );
}
