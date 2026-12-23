import { zodResolver } from '@hookform/resolvers/zod';
import {
  PROJECT_ROLE_LABELS,
  REQUEST_PRIORITIES,
  REQUEST_PRIORITY_LABELS,
  REQUEST_TYPES,
  REQUEST_TYPE_LABELS,
  TEAM_ROLES,
  createRequestSchema,
  formatDateOnly,
  isValidDateOnly,
  type ProjectDto,
} from '@teevrakarya/shared';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import { z } from 'zod';
import { Field } from '@/components/common/Field';
import { FormAlert } from '@/components/common/FormAlert';
import { NativeSelect } from '@/components/common/NativeSelect';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useProjectMembers } from '@/features/projects/queries';
import { applyFieldErrors, errorMessage } from '@/lib/errors';
import { useCreateRequest, useMeetings } from './queries';

const formSchema = z.object({
  title: createRequestSchema.shape.title,
  description: z.string().trim().max(10_000, { error: 'Keep it under 10,000 characters' }),
  type: z.enum(REQUEST_TYPES),
  internal: z.boolean(),
  meetingId: z.string(),
  priority: z.enum(REQUEST_PRIORITIES),
  dueDate: z
    .string()
    .refine((value) => value === '' || isValidDateOnly(value), { error: 'Choose a valid date' }),
  assigneeIds: z.array(z.string()),
});
type Values = z.infer<typeof formSchema>;

/**
 * One form, shaped by role: clients describe the request; the team can also assign it and set a
 * due date; only the PM sets priority; developers create team-only tasks.
 */
export function NewRequestDialog({
  project,
  open,
  onOpenChange,
  onCreated,
}: {
  project: ProjectDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: (key: string) => void;
}) {
  const create = useCreateRequest(project.id);
  const meetings = useMeetings(project.id);
  const members = useProjectMembers(project.id);
  const [formError, setFormError] = useState<string | null>(null);
  const has = (permission: string) => (project.permissions as string[]).includes(permission);
  const canSubmit = has('request.submit');
  const canInternal = has('request.createInternal');
  const canAssign = has('request.assign');
  const canPriority = has('request.setPriority');
  const teamMembers = (members.data ?? []).filter((member) =>
    (TEAM_ROLES as readonly string[]).includes(member.role),
  );

  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<Values>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      title: '',
      description: '',
      type: 'feature',
      internal: !canSubmit,
      meetingId: '',
      priority: 'medium',
      dueDate: '',
      assigneeIds: [],
    },
  });

  function close(next: boolean) {
    if (!next) {
      reset();
      setFormError(null);
    }
    onOpenChange(next);
  }

  const onSubmit = handleSubmit(async (values) => {
    setFormError(null);
    try {
      const request = await create.mutateAsync({
        title: values.title,
        type: values.type,
        ...(values.description ? { description: values.description } : {}),
        ...(canSubmit && canInternal ? { internal: values.internal } : {}),
        ...(values.meetingId ? { meetingId: values.meetingId } : {}),
        ...(canPriority ? { priority: values.priority } : {}),
        ...(canAssign && values.dueDate ? { dueDate: values.dueDate } : {}),
        ...(canAssign && values.assigneeIds.length ? { assigneeIds: values.assigneeIds } : {}),
      });
      toast.success(`${request.key} created.`);
      close(false);
      onCreated(request.key);
    } catch (error) {
      if (
        !applyFieldErrors(error, setError, [
          'title',
          'description',
          'type',
          'meetingId',
          'dueDate',
          'assigneeIds',
        ])
      ) {
        setFormError(errorMessage(error));
      }
    }
  });

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{canSubmit ? 'New request' : 'New internal task'}</DialogTitle>
          <DialogDescription>
            {project.role === 'client_member'
              ? 'Your client owner confirms new requests before the team approves them.'
              : canSubmit
                ? 'It gets an ID like TK-12 and appears on the board.'
                : 'Internal tasks are visible to the team only.'}
          </DialogDescription>
        </DialogHeader>
        <form
          id="new-request"
          onSubmit={(event) => void onSubmit(event)}
          noValidate
          className="grid gap-5"
        >
          {formError ? <FormAlert>{formError}</FormAlert> : null}
          <Field id="request-title" label="Title" error={errors.title?.message}>
            {(field) => (
              <Input
                autoFocus
                placeholder="Checkout total is wrong for coupons"
                {...field}
                {...register('title')}
              />
            )}
          </Field>
          <Field
            id="request-description"
            label="Details"
            optional
            error={errors.description?.message}
          >
            {(field) => (
              <Textarea
                rows={4}
                placeholder="What happens, what should happen, steps or screens…"
                {...field}
                {...register('description')}
              />
            )}
          </Field>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field id="request-type" label="Type" error={errors.type?.message}>
              {(field) => (
                <NativeSelect {...field} {...register('type')}>
                  {REQUEST_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {REQUEST_TYPE_LABELS[type]}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
            <Field id="request-meeting" label="Meeting" optional error={errors.meetingId?.message}>
              {(field) => (
                <NativeSelect {...field} {...register('meetingId')}>
                  <option value="">None</option>
                  {(meetings.data ?? []).map((meeting) => (
                    <option key={meeting.id} value={meeting.id}>
                      {meeting.title} · {formatDateOnly(meeting.date)}
                    </option>
                  ))}
                </NativeSelect>
              )}
            </Field>
            {canPriority ? (
              <Field id="request-priority" label="Priority">
                {(field) => (
                  <NativeSelect {...field} {...register('priority')}>
                    {REQUEST_PRIORITIES.map((priority) => (
                      <option key={priority} value={priority}>
                        {REQUEST_PRIORITY_LABELS[priority]}
                      </option>
                    ))}
                  </NativeSelect>
                )}
              </Field>
            ) : null}
            {canAssign ? (
              <Field id="request-due" label="Due date" optional error={errors.dueDate?.message}>
                {(field) => <Input type="date" {...field} {...register('dueDate')} />}
              </Field>
            ) : null}
          </div>

          {canAssign && teamMembers.length > 0 ? (
            <fieldset className="grid gap-2">
              <legend className="mb-1 text-sm font-medium">Assign to</legend>
              <Controller
                control={control}
                name="assigneeIds"
                render={({ field }) => (
                  <div className="grid max-h-40 gap-1 overflow-y-auto rounded-md border p-2">
                    {teamMembers.map((member) => {
                      const checked = field.value.includes(member.userId);
                      return (
                        <label
                          key={member.userId}
                          className="flex items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted"
                        >
                          <Checkbox
                            checked={checked}
                            onCheckedChange={(next) =>
                              field.onChange(
                                next === true
                                  ? [...field.value, member.userId]
                                  : field.value.filter((id) => id !== member.userId),
                              )
                            }
                          />
                          <span className="flex-1">{member.name}</span>
                          <span className="text-xs text-muted-foreground">
                            {PROJECT_ROLE_LABELS[member.role]}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                )}
              />
            </fieldset>
          ) : null}

          {canSubmit && canInternal ? (
            <Controller
              control={control}
              name="internal"
              render={({ field }) => (
                <label className="flex items-start gap-3 text-sm">
                  <Checkbox
                    checked={field.value}
                    onCheckedChange={(next) => field.onChange(next === true)}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-medium">Team-only task</span>
                    <span className="block text-muted-foreground">
                      Hidden from the client. Skips client approval and acceptance.
                    </span>
                  </span>
                </label>
              )}
            />
          ) : null}
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => close(false)}>
            Cancel
          </Button>
          <Button type="submit" form="new-request" disabled={isSubmitting}>
            {isSubmitting ? <Loader2 className="animate-spin" /> : null}
            Create
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
