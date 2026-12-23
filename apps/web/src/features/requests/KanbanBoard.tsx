import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  closestCorners,
  useDroppable,
  useSensor,
  useSensors,
  type Announcements,
  type DragEndEvent,
  type DragOverEvent,
  type Over,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  REQUEST_STATUSES,
  REQUEST_STATUS_LABELS,
  checkMove,
  type ProjectRole,
  type RequestDto,
  type RequestStatus,
} from '@teevrakarya/shared';
import { GripVertical } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { useScrollEdges } from '@/hooks/use-scroll-edges';
import { cn } from '@/lib/utils';
import { rankAt, type Columns } from './board-utils';
import { RequestCard } from './RequestCard';

interface DropData {
  type: 'column' | 'card';
  status: RequestStatus;
}

interface BoardProps {
  columns: Columns;
  role: ProjectRole;
  userId: string;
  onOpen: (request: RequestDto) => void;
  onMove: (request: RequestDto, status: RequestStatus, rank?: number) => void;
}

function canReorder(request: RequestDto, role: ProjectRole, userId: string): boolean {
  return checkMove({
    role,
    from: request.status,
    to: request.status,
    isAssignee: request.assignees.some((person) => person.id === userId),
    internal: request.internal,
    confirmed: !request.needsConfirmation || Boolean(request.confirmedAt),
  }).ok;
}

function SortableCard({
  request,
  draggable,
  onOpen,
  onMove,
}: {
  request: RequestDto;
  draggable: boolean;
  onOpen: () => void;
  onMove: (status: RequestStatus) => void;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: request.id,
    data: { type: 'card', status: request.status } satisfies DropData,
    disabled: !draggable,
  });
  // Mouse and touch can drag the whole card; the keyboard uses the handle, so keys pressed on
  // the card's buttons never start a drag by accident.
  const { onKeyDown: _keyboard, ...pointerListeners } = listeners ?? {};

  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn('touch-manipulation', isDragging && 'opacity-40')}
      {...(draggable ? pointerListeners : {})}
    >
      <RequestCard
        request={request}
        onOpen={onOpen}
        onMove={onMove}
        dragHandle={
          draggable ? (
            <button
              type="button"
              ref={setActivatorNodeRef}
              {...attributes}
              {...listeners}
              aria-label={`Drag ${request.key} to another place`}
              className="-mt-0.5 -mr-1 cursor-grab rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring active:cursor-grabbing"
            >
              <GripVertical className="size-4" aria-hidden="true" />
            </button>
          ) : null
        }
      />
    </li>
  );
}

function Column({
  status,
  requests,
  highlight,
  children,
}: {
  status: RequestStatus;
  requests: RequestDto[];
  highlight: boolean;
  children: React.ReactNode;
}) {
  const { setNodeRef } = useDroppable({
    id: `column:${status}`,
    data: { type: 'column', status } satisfies DropData,
  });
  return (
    <section
      aria-labelledby={`column-${status}`}
      className="flex w-[17rem] shrink-0 snap-start flex-col rounded-xl bg-muted/60 sm:w-72"
    >
      <header className="flex items-center justify-between px-3 pt-3 pb-1">
        <h2 id={`column-${status}`} className="text-sm font-semibold">
          {REQUEST_STATUS_LABELS[status]}
        </h2>
        <span className="rounded-full bg-background px-2 py-0.5 text-xs font-medium text-muted-foreground">
          {requests.length}
        </span>
      </header>
      <SortableContext
        id={status}
        items={requests.map((request) => request.id)}
        strategy={verticalListSortingStrategy}
      >
        <ol
          ref={setNodeRef}
          className={cn(
            'flex min-h-28 flex-1 flex-col gap-2 rounded-lg p-2 transition-colors',
            highlight && 'bg-primary/5 ring-2 ring-primary/30',
          )}
        >
          {children}
          {requests.length === 0 ? (
            <li className="rounded-lg border border-dashed py-6 text-center text-xs text-muted-foreground">
              No cards
            </li>
          ) : null}
        </ol>
      </SortableContext>
    </section>
  );
}

export function KanbanBoard({ columns, role, userId, onOpen, onMove }: BoardProps) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  const [activeId, setActiveId] = useState<string | null>(null);
  const [overStatus, setOverStatus] = useState<RequestStatus | null>(null);

  const byId = useMemo(
    () =>
      new Map(
        REQUEST_STATUSES.flatMap((status) => columns[status]).map((request) => [
          request.id,
          request,
        ]),
      ),
    [columns],
  );
  const active = activeId ? byId.get(activeId) : undefined;
  const statusOf = (over: Over | null): RequestStatus | null =>
    (over?.data.current as DropData | undefined)?.status ?? null;
  const label = (id: string | number) => byId.get(String(id))?.key ?? 'Card';

  const announcements: Announcements = {
    onDragStart: ({ active: item }) => `Picked up ${label(item.id)}.`,
    onDragOver: ({ active: item, over }) => {
      const status = statusOf(over);
      return status
        ? `${label(item.id)} is over ${REQUEST_STATUS_LABELS[status]}.`
        : `${label(item.id)} is not over a column.`;
    },
    onDragEnd: ({ active: item, over }) => {
      const status = statusOf(over);
      return status
        ? `${label(item.id)} was dropped in ${REQUEST_STATUS_LABELS[status]}.`
        : `${label(item.id)} was dropped.`;
    },
    onDragCancel: ({ active: item }) => `Moving ${label(item.id)} was cancelled.`,
  };

  function handleDragOver(event: DragOverEvent) {
    setOverStatus(statusOf(event.over));
  }

  function handleDragEnd(event: DragEndEvent) {
    setActiveId(null);
    setOverStatus(null);
    const request = byId.get(String(event.active.id));
    const data = event.over?.data.current as DropData | undefined;
    if (!request || !event.over || !data) return;

    const target = data.status;
    const fullColumn = columns[target];
    const overIndex =
      data.type === 'card' ? fullColumn.findIndex((item) => item.id === event.over?.id) : -1;
    const index = overIndex >= 0 ? overIndex : fullColumn.length;
    if (target === request.status && fullColumn[index]?.id === request.id) return;

    if (target !== request.status && !request.can.moveTo.includes(target)) {
      const check = checkMove({
        role,
        from: request.status,
        to: target,
        isAssignee: request.assignees.some((person) => person.id === userId),
        internal: request.internal,
        confirmed: !request.needsConfirmation || Boolean(request.confirmedAt),
      });
      toast.error(check.ok ? 'That move is not allowed.' : check.reason);
      return;
    }
    const withoutCard = fullColumn.filter((item) => item.id !== request.id);
    onMove(request, target, rankAt(withoutCard, Math.min(index, withoutCard.length)));
  }

  const { ref: scrollerRef, style: scrollerStyle } = useScrollEdges<HTMLDivElement>(columns);

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCorners}
      onDragStart={(event) => setActiveId(String(event.active.id))}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={() => {
        setActiveId(null);
        setOverStatus(null);
      }}
      accessibility={{
        announcements,
        screenReaderInstructions: {
          draggable:
            'To move a card, press space on its drag handle, use the arrow keys, then press space again to drop it or escape to cancel. Each card also has a Move menu.',
        },
      }}
    >
      <div
        ref={scrollerRef}
        style={scrollerStyle}
        className="-mx-4 flex snap-x snap-mandatory gap-3 overflow-x-auto px-4 pb-4 sm:mx-0 sm:px-0 lg:snap-none"
      >
        {REQUEST_STATUSES.map((status) => (
          <Column
            key={status}
            status={status}
            requests={columns[status]}
            highlight={overStatus === status && activeId !== null}
          >
            {columns[status].map((request) => (
              <SortableCard
                key={request.id}
                request={request}
                draggable={request.can.moveTo.length > 0 || canReorder(request, role, userId)}
                onOpen={() => onOpen(request)}
                onMove={(next) => onMove(request, next)}
              />
            ))}
          </Column>
        ))}
      </div>
      <DragOverlay>{active ? <RequestCard request={active} overlay /> : null}</DragOverlay>
    </DndContext>
  );
}
