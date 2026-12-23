import {
  BUDGET_STATUS_LABELS,
  PROJECT_ROLE_LABELS,
  WORKSPACE_ROLE_LABELS,
  type BudgetStatus,
  type ProjectRole,
  type WorkspaceRole,
} from '@teevrakarya/shared';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const PROJECT_ROLE_STYLES: Record<ProjectRole, string> = {
  project_manager: 'bg-accent text-accent-foreground border-transparent',
  tech_lead: 'bg-info-soft text-foreground border-transparent',
  developer: 'bg-secondary text-secondary-foreground border-transparent',
  client_owner: 'bg-warning-soft text-foreground border-transparent',
  client_member: 'bg-muted text-muted-foreground border-transparent',
};

export function RoleBadge({ role, className }: { role: ProjectRole; className?: string }) {
  return (
    <Badge className={cn(PROJECT_ROLE_STYLES[role], className)}>{PROJECT_ROLE_LABELS[role]}</Badge>
  );
}

export function WorkspaceRoleBadge({ role }: { role: WorkspaceRole }) {
  return (
    <Badge
      variant={role === 'member' ? 'secondary' : 'default'}
      className={role === 'owner' ? '' : undefined}
    >
      {WORKSPACE_ROLE_LABELS[role]}
    </Badge>
  );
}

const BUDGET_STYLES: Record<BudgetStatus, string> = {
  on_track: 'bg-success-soft text-success border-transparent',
  at_risk: 'bg-warning-soft text-warning border-transparent',
  over: 'bg-destructive/10 text-destructive border-transparent',
};

export function BudgetBadge({ status }: { status: BudgetStatus | null }) {
  if (!status) return <Badge variant="outline">Not set</Badge>;
  return <Badge className={BUDGET_STYLES[status]}>{BUDGET_STATUS_LABELS[status]}</Badge>;
}
