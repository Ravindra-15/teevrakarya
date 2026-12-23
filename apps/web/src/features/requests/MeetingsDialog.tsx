import {
  formatDateOnly,
  todayInTimeZone,
  type MeetingDto,
  type ProjectDto,
} from '@teevrakarya/shared';
import { CalendarDays, Loader2, Pencil } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { EmptyState, ErrorState } from '@/components/common/States';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { useFormatters } from '@/hooks/use-formatters';
import { errorMessage } from '@/lib/errors';
import { useMeetings, useSaveMeeting } from './queries';

function MeetingForm({
  initial,
  submitLabel,
  saving,
  onSubmit,
  onCancel,
}: {
  initial: { title: string; date: string };
  submitLabel: string;
  saving: boolean;
  onSubmit: (values: { title: string; date: string }) => void;
  onCancel?: () => void;
}) {
  const [title, setTitle] = useState(initial.title);
  const [date, setDate] = useState(initial.date);
  const valid = title.trim().length >= 2 && /^\d{4}-\d{2}-\d{2}$/.test(date);
  return (
    <form
      className="flex flex-col gap-2 sm:flex-row sm:items-end"
      onSubmit={(event) => {
        event.preventDefault();
        if (valid) onSubmit({ title: title.trim(), date });
      }}
    >
      <label className="grid flex-1 gap-1.5 text-sm font-medium">
        Meeting name
        <Input
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="19 Dec demo"
          maxLength={100}
        />
      </label>
      <label className="grid gap-1.5 text-sm font-medium">
        Date
        <Input
          type="date"
          value={date}
          onChange={(event) => setDate(event.target.value)}
          className="sm:w-40"
        />
      </label>
      <div className="flex gap-2">
        <Button type="submit" disabled={!valid || saving}>
          {saving ? <Loader2 className="animate-spin" /> : null}
          {submitLabel}
        </Button>
        {onCancel ? (
          <Button type="button" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
      </div>
    </form>
  );
}

/** Meetings group feedback (for example "19 Dec demo"). */
export function MeetingsDialog({
  project,
  open,
  onOpenChange,
}: {
  project: ProjectDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const meetings = useMeetings(project.id);
  const save = useSaveMeeting(project.id);
  const { timeZone } = useFormatters();
  const [editing, setEditing] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);
  const canManage = project.permissions.includes('meeting.manage');

  function submit(values: { title: string; date: string }, meeting?: MeetingDto) {
    save.mutate(
      { ...values, ...(meeting ? { meetingId: meeting.id } : {}) },
      {
        onSuccess: () => {
          toast.success(meeting ? 'Meeting updated.' : 'Meeting added.');
          setEditing(null);
          setFormKey((key) => key + 1);
        },
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Meetings</DialogTitle>
          <DialogDescription>Group feedback by the meeting or demo it came from.</DialogDescription>
        </DialogHeader>
        {canManage ? (
          <MeetingForm
            key={formKey}
            initial={{ title: '', date: todayInTimeZone(timeZone) }}
            submitLabel="Add"
            saving={save.isPending && editing === null}
            onSubmit={(values) => submit(values)}
          />
        ) : null}
        {meetings.isPending ? (
          <div className="grid gap-2" role="status" aria-label="Loading meetings">
            <Skeleton className="h-12 w-full" />
            <Skeleton className="h-12 w-full" />
          </div>
        ) : meetings.isError ? (
          <ErrorState error={meetings.error} onRetry={() => void meetings.refetch()} />
        ) : meetings.data.length === 0 ? (
          <EmptyState
            icon={CalendarDays}
            title="No meetings yet"
            description="Add one to group the feedback from a demo or call."
          />
        ) : (
          <ul className="divide-y rounded-lg border">
            {meetings.data.map((meeting) => (
              <li key={meeting.id} className="px-4 py-3">
                {editing === meeting.id ? (
                  <MeetingForm
                    initial={{ title: meeting.title, date: meeting.date }}
                    submitLabel="Save"
                    saving={save.isPending}
                    onSubmit={(values) => submit(values, meeting)}
                    onCancel={() => setEditing(null)}
                  />
                ) : (
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate font-medium">{meeting.title}</p>
                      <p className="text-sm text-muted-foreground">
                        {formatDateOnly(meeting.date)} · {meeting.requestCount} request
                        {meeting.requestCount === 1 ? '' : 's'}
                      </p>
                    </div>
                    {canManage ? (
                      <Button
                        size="icon-sm"
                        variant="ghost"
                        aria-label={`Edit ${meeting.title}`}
                        onClick={() => setEditing(meeting.id)}
                      >
                        <Pencil />
                      </Button>
                    ) : null}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
