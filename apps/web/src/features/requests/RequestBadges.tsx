import {
  REQUEST_PRIORITY_LABELS,
  REQUEST_STATUS_LABELS,
  REQUEST_TYPE_LABELS,
  type RequestPriority,
  type RequestStatus,
  type RequestType,
} from '@teevrakarya/shared';
import { Bug, Lightbulb, Lock, Repeat2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

const STATUS_STYLES: Record<RequestStatus, string> = {
  requested: 'bg-muted text-muted-foreground',
  approved: 'bg-info-soft text-foreground',
  in_progress: 'bg-accent text-accent-foreground',
  in_review: 'bg-warning-soft text-foreground',
  done: 'bg-success-soft text-success',
  client_accepted: 'bg-success text-primary-foreground',
};

export function StatusBadge({ status, className }: { status: RequestStatus; className?: string }) {
  return (
    <Badge className={cn('border-transparent', STATUS_STYLES[status], className)}>
      {REQUEST_STATUS_LABELS[status]}
    </Badge>
  );
}

const TYPE_ICONS = { bug: Bug, change: Repeat2, feature: Lightbulb } as const;

export function TypeBadge({ type }: { type: RequestType }) {
  const Icon = TYPE_ICONS[type];
  return (
    <Badge variant="outline" className="gap-1">
      <Icon aria-hidden="true" /> {REQUEST_TYPE_LABELS[type]}
    </Badge>
  );
}

const PRIORITY_STYLES: Record<RequestPriority, string> = {
  low: 'text-muted-foreground',
  medium: 'text-muted-foreground',
  high: 'bg-warning-soft text-warning border-transparent',
  urgent: 'bg-destructive/10 text-destructive border-transparent',
};

export function PriorityBadge({ priority }: { priority: RequestPriority }) {
  return (
    <Badge variant="outline" className={PRIORITY_STYLES[priority]}>
      {REQUEST_PRIORITY_LABELS[priority]}
    </Badge>
  );
}

export function TeamOnlyBadge() {
  return (
    <Badge variant="outline" className="gap-1">
      <Lock aria-hidden="true" /> Team only
    </Badge>
  );
}
