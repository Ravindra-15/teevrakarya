import { formatDateOnly, type RequestDto } from '@teevrakarya/shared';
import { AssigneeStack } from './RequestCard';
import { PriorityBadge, StatusBadge, TeamOnlyBadge, TypeBadge } from './RequestBadges';

/** The same requests as a list: easier to scan, and an alternative to dragging. */
export function RequestList({
  requests,
  onOpen,
}: {
  requests: RequestDto[];
  onOpen: (request: RequestDto) => void;
}) {
  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <table className="hidden w-full text-sm md:table">
        <caption className="sr-only">Requests</caption>
        <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-medium">
              ID
            </th>
            <th scope="col" className="px-4 py-2.5 font-medium">
              Title
            </th>
            <th scope="col" className="px-4 py-2.5 font-medium">
              Status
            </th>
            <th scope="col" className="hidden px-4 py-2.5 font-medium lg:table-cell">
              Type
            </th>
            <th scope="col" className="px-4 py-2.5 font-medium">
              Priority
            </th>
            <th scope="col" className="px-4 py-2.5 font-medium">
              People
            </th>
            <th scope="col" className="px-4 py-2.5 font-medium">
              Due
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {requests.map((request) => (
            <tr key={request.id} className="hover:bg-muted/40">
              <td className="px-4 py-3 font-mono text-xs text-muted-foreground">{request.key}</td>
              <td className="max-w-md px-4 py-3">
                <button
                  type="button"
                  onClick={() => onOpen(request)}
                  className="line-clamp-2 rounded-sm text-left font-medium hover:underline focus-visible:outline-2 focus-visible:outline-ring"
                >
                  {request.title}
                </button>
                {request.internal ? <TeamOnlyBadge /> : null}
              </td>
              <td className="px-4 py-3">
                <StatusBadge status={request.status} />
              </td>
              <td className="hidden px-4 py-3 lg:table-cell">
                <TypeBadge type={request.type} />
              </td>
              <td className="px-4 py-3">
                <PriorityBadge priority={request.priority} />
              </td>
              <td className="px-4 py-3">
                <AssigneeStack request={request} />
              </td>
              <td className="px-4 py-3 whitespace-nowrap text-muted-foreground">
                {request.dueDate ? formatDateOnly(request.dueDate) : '—'}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      <ul className="divide-y md:hidden">
        {requests.map((request) => (
          <li key={request.id}>
            <button
              type="button"
              onClick={() => onOpen(request)}
              className="flex w-full flex-col gap-2 px-4 py-3 text-left hover:bg-muted/40 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
            >
              <span className="flex items-center justify-between gap-2">
                <span className="font-mono text-xs text-muted-foreground">{request.key}</span>
                <StatusBadge status={request.status} />
              </span>
              <span className="font-medium">{request.title}</span>
              <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <TypeBadge type={request.type} />
                {request.dueDate ? <span>Due {formatDateOnly(request.dueDate)}</span> : null}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
