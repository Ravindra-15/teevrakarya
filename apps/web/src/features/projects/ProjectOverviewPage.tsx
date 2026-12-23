import { zodResolver } from '@hookform/resolvers/zod';
import {
  BUDGET_STATUSES,
  BUDGET_STATUS_LABELS,
  PROJECT_ROLE_DESCRIPTIONS,
  can,
  isClientRole,
  projectDescriptionSchema,
  projectNameSchema,
  type BudgetStatus,
  type ProjectDto,
} from '@teevrakarya/shared';
import { Check, Inbox, Loader2, Pencil, Users } from 'lucide-react';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Link } from 'react-router';
import { toast } from 'sonner';
import { z } from 'zod';
import { BudgetBadge, RoleBadge } from '@/components/common/Badges';
import { Field } from '@/components/common/Field';
import { EmptyState } from '@/components/common/States';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { useFormatters } from '@/hooks/use-formatters';
import { applyFieldErrors, errorMessage } from '@/lib/errors';
import { PERMISSION_LABELS } from '@/lib/permission-labels';
import { useProjectContext } from './project-context';
import { useUpdateProject } from './queries';

export function ProjectOverviewPage() {
  const { project } = useProjectContext();
  const { date } = useFormatters();
  const [editing, setEditing] = useState(false);
  const client = isClientRole(project.role);

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="grid content-start gap-6 lg:col-span-2">
        <Card>
          <CardHeader>
            <CardTitle>Requests</CardTitle>
            <CardDescription>
              Each request gets an ID like {project.keyPrefix}-1, {project.keyPrefix}-2 and so on.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <EmptyState
              icon={Inbox}
              title="No requests yet"
              description={
                client
                  ? 'Your feedback will show up here as requests you can follow from start to finish.'
                  : 'Client feedback will turn into requests here, with the commits that deliver them.'
              }
            />
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-start justify-between gap-4">
            <div className="space-y-1.5">
              <CardTitle>About this project</CardTitle>
              <CardDescription>Started {date(project.createdAt)}</CardDescription>
            </div>
            {can(project.role, 'project.update') ? (
              <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
                <Pencil /> Edit
              </Button>
            ) : null}
          </CardHeader>
          <CardContent>
            <p className="whitespace-pre-line text-muted-foreground">
              {project.description || 'No description yet.'}
            </p>
          </CardContent>
        </Card>
      </div>

      <div className="grid content-start gap-6">
        <AccessCard project={project} />
        {'budgetStatus' in project ? <BudgetCard project={project} /> : null}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <Users className="size-5" aria-hidden="true" /> People
            </CardTitle>
            <CardDescription>
              See who is on this project
              {project.invitableRoles.length ? ' and invite more people' : ''}.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="outline" className="w-full">
              <Link to="members">Open the people list</Link>
            </Button>
          </CardContent>
        </Card>
      </div>

      <EditProjectDialog project={project} open={editing} onOpenChange={setEditing} />
    </div>
  );
}

/** Shows what this person's role allows: the same permission map the server enforces. */
function AccessCard({ project }: { project: ProjectDto }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Your access</CardTitle>
        <CardDescription className="flex flex-wrap items-center gap-2">
          <RoleBadge role={project.role} />
          {project.access === 'workspace_admin' ? <span>through your workspace role</span> : null}
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        <p className="text-sm text-muted-foreground">{PROJECT_ROLE_DESCRIPTIONS[project.role]}</p>
        <ul className="grid gap-2 text-sm">
          {project.permissions.map((permission) => (
            <li key={permission} className="flex items-start gap-2">
              <Check className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
              <span>{PERMISSION_LABELS[permission]}</span>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}

function BudgetCard({ project }: { project: ProjectDto }) {
  const update = useUpdateProject(project.id);
  const canEdit = can(project.role, 'commercial.edit');
  const current = project.budgetStatus ?? null;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Budget status</CardTitle>
        <CardDescription>Only project managers and the client owner can see this.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3">
        {canEdit ? (
          <Select
            value={current ?? 'none'}
            disabled={update.isPending}
            onValueChange={(value) =>
              update.mutate(
                { budgetStatus: value === 'none' ? null : (value as BudgetStatus) },
                {
                  onSuccess: () => toast.success('Budget status updated.'),
                  onError: (error) => toast.error(errorMessage(error)),
                },
              )
            }
          >
            <SelectTrigger className="w-full" aria-label="Budget status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">Not set</SelectItem>
              {BUDGET_STATUSES.map((status) => (
                <SelectItem key={status} value={status}>
                  {BUDGET_STATUS_LABELS[status]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        ) : (
          <BudgetBadge status={current} />
        )}
      </CardContent>
    </Card>
  );
}

const editSchema = z.object({ name: projectNameSchema, description: projectDescriptionSchema });
type EditValues = z.infer<typeof editSchema>;

function EditProjectDialog({
  project,
  open,
  onOpenChange,
}: {
  project: ProjectDto;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const update = useUpdateProject(project.id);
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<EditValues>({
    resolver: zodResolver(editSchema),
    values: { name: project.name, description: project.description },
  });

  const onSubmit = handleSubmit(async (values) => {
    try {
      await update.mutateAsync(values);
      toast.success('Project updated.');
      onOpenChange(false);
    } catch (error) {
      if (!applyFieldErrors(error, setError, ['name', 'description']))
        toast.error(errorMessage(error));
    }
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Edit project</DialogTitle>
          <DialogDescription>
            Everyone in the project sees the name and description.
          </DialogDescription>
        </DialogHeader>
        <form
          id="edit-project"
          onSubmit={(event) => void onSubmit(event)}
          noValidate
          className="grid gap-5"
        >
          <Field id="edit-name" label="Project name" error={errors.name?.message}>
            {(field) => <Input {...field} {...register('name')} />}
          </Field>
          <Field
            id="edit-description"
            label="Description"
            optional
            error={errors.description?.message}
          >
            {(field) => <Textarea rows={4} {...field} {...register('description')} />}
          </Field>
        </form>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="edit-project" disabled={isSubmitting}>
            {isSubmitting ? <Loader2 className="animate-spin" /> : null}
            Save changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
