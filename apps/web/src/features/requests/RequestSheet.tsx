import {
  PROJECT_ROLE_LABELS,
  REQUEST_PRIORITIES,
  REQUEST_PRIORITY_LABELS,
  REQUEST_STATUS_LABELS,
  REQUEST_TYPES,
  REQUEST_TYPE_LABELS,
  TEAM_ROLES,
  formatDateOnly,
  formatINR,
  isClientRole,
  type ProjectDto,
  type RequestDto,
  type RequestPriority,
  type RequestStatus,
  type RequestType,
  type UpdateRequestInput,
} from '@teevrakarya/shared';
import {
  Archive,
  ArchiveRestore,
  CheckCheck,
  Loader2,
  MessageSquareText,
  Pencil,
  RotateCcw,
  ThumbsUp,
  UserPlus,
} from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { DoneWhenEditor, DoneWhenList } from '@/components/common/DoneWhen';
import { cleanDoneWhen } from '@/components/common/done-when';
import { NativeSelect } from '@/components/common/NativeSelect';
import { ErrorState } from '@/components/common/States';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { useCurrentUser } from '@/features/auth/use-auth';
import { RequestCodeSection } from '@/features/code/RequestCodeSection';
import { useProjectMembers } from '@/features/projects/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { isApiError } from '@/lib/errors';
import { CommentsPanel } from './CommentsPanel';
import { AcceptDialog } from './ReopenDialog';
import {
  useArchiveRequest,
  useConfirmRequest,
  useMeetings,
  useMoveRequest,
  useRequestDetail,
  useUpdateRequest,
} from './queries';
import { AssigneeStack } from './RequestCard';
import { PriorityBadge, StatusBadge, TeamOnlyBadge, TypeBadge } from './RequestBadges';

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_minmax(0,1fr)] items-center gap-3 py-2 text-sm">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

export function RequestSheet({
  project,
  requestKey,
  onClose,
  onReopen,
}: {
  project: ProjectDto;
  requestKey: string | null;
  onClose: () => void;
  onReopen: (request: RequestDto) => void;
}) {
  const detail = useRequestDetail(project.id, requestKey);
  return (
    <Sheet open={Boolean(requestKey)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto p-0 sm:max-w-xl">
        {detail.data ? (
          <RequestDetail
            key={detail.data.id}
            project={project}
            request={detail.data}
            onReopen={onReopen}
          />
        ) : detail.isError ? (
          <div className="p-6">
            <SheetHeader className="p-0 pb-4">
              <SheetTitle>Request not available</SheetTitle>
              <SheetDescription>
                It may have been archived, or you may not have access to it.
              </SheetDescription>
            </SheetHeader>
            {!isApiError(detail.error, 'NOT_FOUND') ? (
              <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
            ) : null}
          </div>
        ) : (
          <div className="grid gap-4 p-6" role="status" aria-label="Loading request">
            <SheetTitle className="sr-only">Loading request</SheetTitle>
            <SheetDescription className="sr-only">Please wait.</SheetDescription>
            <Skeleton className="h-6 w-24" />
            <Skeleton className="h-8 w-3/4" />
            <Skeleton className="h-40 w-full" />
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
}

function RequestDetail({
  project,
  request,
  onReopen,
}: {
  project: ProjectDto;
  request: RequestDto;
  onReopen: (request: RequestDto) => void;
}) {
  const { date } = useFormatters();
  const update = useUpdateRequest(project.id);
  const move = useMoveRequest(project.id);
  const confirm = useConfirmRequest(project.id);
  const archive = useArchiveRequest(project.id);
  const meetings = useMeetings(project.id);
  const members = useProjectMembers(project.id);
  const [editingText, setEditingText] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [accepting, setAccepting] = useState(false);
  const archived = Boolean(request.archivedAt);

  const save = (changes: Omit<UpdateRequestInput, 'version'>, message?: string) =>
    update.mutate(
      { key: request.key, version: request.version, ...changes },
      { onSuccess: () => (message ? toast.success(message) : undefined) },
    );
  const moveTo = (status: RequestStatus) => {
    if (
      (request.status === 'done' || request.status === 'client_accepted') &&
      status === 'in_progress'
    ) {
      onReopen(request);
      return;
    }
    move.mutate(
      { key: request.key, version: request.version, status },
      {
        onSuccess: () => toast.success(`${request.key} moved to ${REQUEST_STATUS_LABELS[status]}.`),
      },
    );
  };

  const teamMembers = (members.data ?? []).filter((member) =>
    (TEAM_ROLES as readonly string[]).includes(member.role),
  );
  const showCommercial = 'estimate' in request;
  const canChangeMeeting = request.can.edit || request.can.assign;
  const isClient = project.role === 'client_owner' || project.role === 'client_member';
  const user = useCurrentUser();
  // The feedback page checks access again; the link is shown only to people who can open it.
  const canOpenFeedback =
    project.permissions.includes('feedback.viewAll') ||
    request.createdBy?.id === user.id ||
    (project.permissions.includes('feedback.viewClient') && isClientRole(request.createdByRole));

  return (
    <div className="flex flex-col">
      <SheetHeader className="gap-3 border-b p-6 pr-12">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-sm text-muted-foreground">{request.key}</span>
          <StatusBadge status={request.status} />
          {request.internal ? <TeamOnlyBadge /> : null}
          {archived ? <Badge variant="outline">Archived</Badge> : null}
        </div>
        <SheetTitle className="text-xl leading-snug">{request.title}</SheetTitle>
        <SheetDescription>
          {request.createdBy
            ? `${request.createdBy.name} (${PROJECT_ROLE_LABELS[request.createdByRole]})`
            : 'Someone'}{' '}
          · {date(request.createdAt)}
        </SheetDescription>

        <div className="flex flex-wrap gap-2 pt-1">
          {request.can.confirm ? (
            <Button
              size="sm"
              onClick={() =>
                confirm.mutate(
                  { key: request.key, version: request.version },
                  {
                    onSuccess: () =>
                      toast.success('Confirmed. The project manager can approve it now.'),
                  },
                )
              }
              disabled={confirm.isPending}
            >
              <CheckCheck /> Confirm for the team
            </Button>
          ) : null}
          {request.status === 'requested' && request.can.moveTo.includes('approved') ? (
            <Button size="sm" onClick={() => moveTo('approved')} disabled={move.isPending}>
              <ThumbsUp /> Approve
            </Button>
          ) : null}
          {request.can.moveTo.includes('client_accepted') ? (
            <Button size="sm" onClick={() => setAccepting(true)} disabled={move.isPending}>
              <CheckCheck /> Accept
            </Button>
          ) : null}
          {isClient && request.can.moveTo.includes('in_progress') ? (
            <Button size="sm" variant="outline" onClick={() => onReopen(request)}>
              <RotateCcw /> Reopen
            </Button>
          ) : null}
          {!isClient && request.can.moveTo.length > 0 ? (
            <NativeSelect
              aria-label="Move to"
              value=""
              onChange={(event) =>
                event.target.value && moveTo(event.target.value as RequestStatus)
              }
              className="w-44"
            >
              <option value="">Move to…</option>
              {request.can.moveTo.map((status) => (
                <option key={status} value={status}>
                  {REQUEST_STATUS_LABELS[status]}
                </option>
              ))}
            </NativeSelect>
          ) : null}
          {request.can.archive ? (
            <Button size="sm" variant="ghost" onClick={() => setArchiving(true)}>
              {archived ? <ArchiveRestore /> : <Archive />} {archived ? 'Restore' : 'Archive'}
            </Button>
          ) : null}
        </div>
        {request.needsConfirmation && !request.confirmedAt ? (
          <p className="rounded-md bg-warning-soft px-3 py-2 text-xs">
            Waiting for the client owner to confirm this request before the team approves it.
          </p>
        ) : null}
      </SheetHeader>

      <div className="grid gap-6 p-6">
        <section aria-label="Description" className="grid gap-2">
          {editingText ? (
            <TextEditor
              request={request}
              saving={update.isPending}
              onCancel={() => setEditingText(false)}
              onSave={(title, description, doneWhen) =>
                update.mutate(
                  { key: request.key, version: request.version, title, description, doneWhen },
                  { onSuccess: () => setEditingText(false) },
                )
              }
            />
          ) : (
            <>
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-semibold">Details</h3>
                {request.can.edit ? (
                  <Button size="xs" variant="ghost" onClick={() => setEditingText(true)}>
                    <Pencil /> Edit
                  </Button>
                ) : null}
              </div>
              <p className="text-sm wrap-break-word whitespace-pre-wrap text-muted-foreground">
                {request.description || 'No description.'}
              </p>
              <DoneWhenList items={request.doneWhen} />
              {canOpenFeedback && request.feedbackId ? (
                <Link
                  to={`/app/projects/${project.id}/feedback/${request.feedbackId}`}
                  className="inline-flex w-fit items-center gap-1.5 text-sm font-medium text-primary underline-offset-4 hover:underline"
                >
                  <MessageSquareText className="size-4" aria-hidden="true" /> Created from feedback
                </Link>
              ) : null}
            </>
          )}
        </section>

        <dl className="divide-y rounded-lg border px-4">
          <Row label="Type">
            {request.can.edit ? (
              <NativeSelect
                aria-label="Type"
                value={request.type}
                onChange={(event) => save({ type: event.target.value as RequestType })}
              >
                {REQUEST_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {REQUEST_TYPE_LABELS[type]}
                  </option>
                ))}
              </NativeSelect>
            ) : (
              <TypeBadge type={request.type} />
            )}
          </Row>
          <Row label="Priority">
            {request.can.setPriority ? (
              <NativeSelect
                aria-label="Priority"
                value={request.priority}
                onChange={(event) => save({ priority: event.target.value as RequestPriority })}
              >
                {REQUEST_PRIORITIES.map((priority) => (
                  <option key={priority} value={priority}>
                    {REQUEST_PRIORITY_LABELS[priority]}
                  </option>
                ))}
              </NativeSelect>
            ) : (
              <PriorityBadge priority={request.priority} />
            )}
            {request.suggestedPriority && request.suggestedPriority !== request.priority ? (
              <p className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                Suggested: {REQUEST_PRIORITY_LABELS[request.suggestedPriority]}
                {request.can.setPriority ? (
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() =>
                      request.suggestedPriority &&
                      save({ priority: request.suggestedPriority }, 'Priority updated.')
                    }
                  >
                    Use it
                  </Button>
                ) : null}
              </p>
            ) : null}
          </Row>
          <Row label="Assignees">
            <div className="flex flex-wrap items-center gap-2">
              {request.assignees.length ? (
                <>
                  <AssigneeStack request={request} />
                  <span className="truncate text-muted-foreground">
                    {request.assignees.map((person) => person.name).join(', ')}
                  </span>
                </>
              ) : (
                <span className="text-muted-foreground">Nobody yet</span>
              )}
              {request.can.assign ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button size="xs" variant="outline">
                      <UserPlus /> Assign
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start" className="w-60">
                    <DropdownMenuLabel>Team members</DropdownMenuLabel>
                    {teamMembers.map((member) => {
                      const assigned = request.assignees.some(
                        (person) => person.id === member.userId,
                      );
                      return (
                        <DropdownMenuCheckboxItem
                          key={member.userId}
                          checked={assigned}
                          onSelect={(event) => event.preventDefault()}
                          onCheckedChange={() =>
                            save({
                              assigneeIds: assigned
                                ? request.assignees
                                    .filter((person) => person.id !== member.userId)
                                    .map((p) => p.id)
                                : [...request.assignees.map((person) => person.id), member.userId],
                            })
                          }
                        >
                          {member.name}
                          <span className="ml-auto text-xs text-muted-foreground">
                            {PROJECT_ROLE_LABELS[member.role]}
                          </span>
                        </DropdownMenuCheckboxItem>
                      );
                    })}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : null}
            </div>
          </Row>
          <Row label="Due date">
            {request.can.assign ? (
              <div className="flex items-center gap-2">
                <Input
                  key={request.version}
                  type="date"
                  aria-label="Due date"
                  defaultValue={request.dueDate ?? ''}
                  onBlur={(event) => {
                    const value = event.target.value || null;
                    if (value !== request.dueDate) save({ dueDate: value });
                  }}
                  className="w-44"
                />
                {request.dueDate ? (
                  <Button size="xs" variant="ghost" onClick={() => save({ dueDate: null })}>
                    Clear
                  </Button>
                ) : null}
              </div>
            ) : (
              <span>{request.dueDate ? formatDateOnly(request.dueDate) : '—'}</span>
            )}
          </Row>
          <Row label="Meeting">
            {canChangeMeeting ? (
              <NativeSelect
                aria-label="Meeting"
                value={request.meeting?.id ?? ''}
                onChange={(event) => save({ meetingId: event.target.value || null })}
              >
                <option value="">None</option>
                {(meetings.data ?? []).map((meeting) => (
                  <option key={meeting.id} value={meeting.id}>
                    {meeting.title} · {formatDateOnly(meeting.date)}
                  </option>
                ))}
              </NativeSelect>
            ) : (
              <span>
                {request.meeting
                  ? `${request.meeting.title} · ${formatDateOnly(request.meeting.date)}`
                  : '—'}
              </span>
            )}
          </Row>
          {showCommercial ? (
            <Row label="Commercial">
              <CommercialEditor
                request={request}
                onSave={(changes) => save(changes, 'Estimate saved.')}
              />
            </Row>
          ) : request.approvedChange ? (
            <Row label="Commercial">
              <Badge variant="outline">Approved change</Badge>
            </Row>
          ) : null}
          <Row label="Progress">
            <ul className="grid gap-0.5 text-xs text-muted-foreground">
              {request.confirmedAt && request.needsConfirmation ? (
                <li>Confirmed by the client · {date(request.confirmedAt)}</li>
              ) : null}
              {request.approvedAt ? <li>Approved · {date(request.approvedAt)}</li> : null}
              {request.doneAt ? <li>Done · {date(request.doneAt)}</li> : null}
              {request.acceptedAt ? (
                <li>Accepted by the client · {date(request.acceptedAt)}</li>
              ) : null}
              {request.reopenCount ? (
                <li>
                  Reopened {request.reopenCount} time{request.reopenCount > 1 ? 's' : ''}
                </li>
              ) : null}
              {!request.approvedAt && !request.confirmedAt ? <li>Waiting for approval</li> : null}
            </ul>
          </Row>
        </dl>

        <RequestCodeSection project={project} request={request} />

        <Separator />
        <CommentsPanel projectId={project.id} request={request} />
      </div>

      <AcceptDialog
        projectId={project.id}
        request={accepting ? request : null}
        onClose={() => setAccepting(false)}
      />
      <ConfirmDialog
        open={archiving}
        onOpenChange={setArchiving}
        title={archived ? `Restore ${request.key}?` : `Archive ${request.key}?`}
        description={
          archived
            ? 'It goes back on the board where it was.'
            : 'It leaves the board for everyone. Nothing is deleted, and you can restore it later.'
        }
        confirmLabel={archived ? 'Restore' : 'Archive'}
        onConfirm={() =>
          archive.mutateAsync({ key: request.key, version: request.version, archived: !archived })
        }
      />
    </div>
  );
}

function TextEditor({
  request,
  saving,
  onSave,
  onCancel,
}: {
  request: RequestDto;
  saving: boolean;
  onSave: (title: string, description: string, doneWhen: string[]) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(request.title);
  const [description, setDescription] = useState(request.description);
  const [doneWhen, setDoneWhen] = useState(request.doneWhen);
  const valid = title.trim().length >= 3;
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) onSave(title.trim(), description.trim(), cleanDoneWhen(doneWhen));
      }}
    >
      <label className="grid gap-1.5 text-sm font-medium">
        Title
        <Input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          maxLength={140}
          aria-invalid={!valid}
        />
      </label>
      {!valid ? <p className="text-sm text-destructive">Use at least 3 characters.</p> : null}
      <label className="grid gap-1.5 text-sm font-medium">
        Description
        <Textarea
          value={description}
          onChange={(event) => setDescription(event.target.value)}
          rows={6}
          maxLength={10000}
        />
      </label>
      <DoneWhenEditor id={`done-${request.id}`} value={doneWhen} onChange={setDoneWhen} />
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={saving || !valid}>
          {saving ? <Loader2 className="animate-spin" /> : null}
          Save
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** Paid-change flag and estimate. Only the PM edits; the client owner sees the values. */
function CommercialEditor({
  request,
  onSave,
}: {
  request: RequestDto;
  onSave: (changes: Omit<UpdateRequestInput, 'version'>) => void;
}) {
  const [hours, setHours] = useState(request.estimate?.hours?.toString() ?? '');
  const [amount, setAmount] = useState(request.estimate?.amountInr?.toString() ?? '');
  const summary = [
    request.estimate?.amountInr !== null && request.estimate?.amountInr !== undefined
      ? formatINR(request.estimate.amountInr)
      : null,
    request.estimate?.hours !== null && request.estimate?.hours !== undefined
      ? `${request.estimate.hours} h`
      : null,
  ]
    .filter(Boolean)
    .join(' · ');

  if (!request.can.editCommercial) {
    return (
      <span>
        {request.isPaidChange ? 'Paid change' : 'In scope'}
        {summary ? ` · ${summary}` : ''}
      </span>
    );
  }

  const parse = (value: string) => (value.trim() === '' ? null : Number(value));
  const parsedHours = parse(hours);
  const parsedAmount = parse(amount);
  const invalid =
    (parsedHours !== null && (!Number.isFinite(parsedHours) || parsedHours < 0)) ||
    (parsedAmount !== null && (!Number.isFinite(parsedAmount) || parsedAmount < 0));

  return (
    <div className="grid gap-2">
      <label className="flex items-center gap-2">
        <Checkbox
          checked={Boolean(request.isPaidChange)}
          onCheckedChange={(checked) => onSave({ isPaidChange: checked === true })}
        />
        Paid change (outside the agreed scope)
      </label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          inputMode="decimal"
          aria-label="Estimated hours"
          placeholder="Hours"
          value={hours}
          onChange={(event) => setHours(event.target.value)}
          className="w-24"
        />
        <Input
          inputMode="decimal"
          aria-label="Estimate in rupees"
          placeholder="₹ Amount"
          value={amount}
          onChange={(event) => setAmount(event.target.value)}
          className="w-32"
        />
        <Button
          size="sm"
          variant="outline"
          disabled={invalid}
          onClick={() =>
            onSave({
              estimate:
                parsedHours === null && parsedAmount === null
                  ? null
                  : { hours: parsedHours, amountInr: parsedAmount },
            })
          }
        >
          Save estimate
        </Button>
      </div>
      {summary ? <p className="text-xs text-muted-foreground">Saved: {summary}</p> : null}
    </div>
  );
}
