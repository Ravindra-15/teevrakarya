import { zodResolver } from '@hookform/resolvers/zod';
import {
  MCP_SCOPES,
  MCP_SCOPE_DESCRIPTIONS,
  MCP_SCOPE_LABELS,
  createMcpTokenSchema,
  type McpCallDto,
  type McpTokenCreatedDto,
  type McpTokenDto,
} from '@teevrakarya/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bot, ClipboardCopy, KeyRound, Loader2, ShieldCheck } from 'lucide-react';
import { useId, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { toast } from 'sonner';
import type { z } from 'zod';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Field } from '@/components/common/Field';
import { EmptyState, ErrorState } from '@/components/common/States';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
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
import { Skeleton } from '@/components/ui/skeleton';
import { useProjects } from '@/features/projects/queries';
import { useFormatters } from '@/hooks/use-formatters';
import { api } from '@/lib/api';
import { applyFieldErrors, errorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';

const tokenKeys = {
  all: ['me', 'mcp-tokens'] as const,
  calls: (id: string) => ['me', 'mcp-tokens', id, 'calls'] as const,
};

function useTokens() {
  return useQuery({
    queryKey: tokenKeys.all,
    queryFn: () => api<{ tokens: McpTokenDto[] }>('/me/mcp-tokens').then((res) => res.tokens),
  });
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${what} copied.`);
  } catch {
    toast.error('Your browser blocked copying. Select the text and copy it instead.');
  }
}

/** The client configuration to paste: Claude Desktop, VS Code and Cursor use the same shape. */
function configFor(token: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        teevrakarya: {
          command: 'node',
          args: ['<path to teevrakarya>/apps/mcp/dist/index.js'],
          env: { TEEVRAKARYA_URL: window.location.origin, TEEVRAKARYA_TOKEN: token },
        },
      },
    },
    null,
    2,
  );
}

type FormValues = z.input<typeof createMcpTokenSchema>;

function CreateTokenDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const formId = useId();
  const queryClient = useQueryClient();
  const projects = useProjects();
  const [created, setCreated] = useState<McpTokenCreatedDto | null>(null);
  const {
    register,
    control,
    handleSubmit,
    setError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(createMcpTokenSchema),
    defaultValues: { name: '', scope: 'read', projectIds: [] },
  });
  const create = useMutation({
    mutationFn: (body: FormValues) =>
      api<McpTokenCreatedDto>('/me/mcp-tokens', { method: 'POST', body }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: tokenKeys.all }),
  });

  function close() {
    onOpenChange(false);
    setCreated(null);
    reset();
  }

  const submit = handleSubmit(async (values) => {
    try {
      setCreated(await create.mutateAsync(values));
    } catch (error) {
      if (!applyFieldErrors(error, setError, ['name', 'scope', 'projectIds'])) {
        toast.error(errorMessage(error));
      }
    }
  });

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent className="sm:max-w-lg">
        {created ? (
          <>
            <DialogHeader>
              <DialogTitle>Copy your token now</DialogTitle>
              <DialogDescription>
                You won’t see it again: Teevrakarya keeps only a fingerprint of it. Treat it like a
                password.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-4">
              <div className="flex gap-2">
                <Input
                  readOnly
                  value={created.token}
                  aria-label="Personal access token"
                  className="font-mono text-xs"
                />
                <Button variant="outline" onClick={() => void copy(created.token, 'Token')}>
                  <ClipboardCopy /> Copy
                </Button>
              </div>
              <div className="grid gap-2">
                <p className="text-sm font-medium">Add Teevrakarya to your AI assistant</p>
                <p className="text-sm text-muted-foreground">
                  Build the server once with{' '}
                  <code className="rounded bg-muted px-1">npm run build -w @teevrakarya/mcp</code>,
                  then paste this into Claude Desktop’s settings (Developer → Edit config), VS Code
                  or Cursor’s MCP settings.
                </p>
                <pre className="max-h-56 overflow-auto rounded-md border bg-muted/50 p-3 text-xs">
                  {configFor(created.token)}
                </pre>
                <Button
                  variant="outline"
                  className="justify-self-start"
                  onClick={() => void copy(configFor(created.token), 'Configuration')}
                >
                  <ClipboardCopy /> Copy configuration
                </Button>
              </div>
            </div>
            <DialogFooter>
              <Button onClick={close}>Done</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>New personal access token</DialogTitle>
              <DialogDescription>
                It acts as you, never with more rights, and expires after 30 days.
              </DialogDescription>
            </DialogHeader>
            <form
              id={formId}
              noValidate
              className="grid gap-5"
              onSubmit={(event) => void submit(event)}
            >
              <Field
                id={`${formId}-name`}
                label="Name"
                error={errors.name?.message}
                description="Where you will use it, e.g. “Claude Desktop on my laptop”."
              >
                {(field) => <Input {...field} {...register('name')} autoComplete="off" />}
              </Field>
              <fieldset className="grid gap-2">
                <legend className="mb-2 text-sm font-medium">What it may do</legend>
                <Controller
                  control={control}
                  name="scope"
                  render={({ field }) => (
                    <div className="grid gap-2" role="radiogroup" aria-label="What it may do">
                      {MCP_SCOPES.map((scope) => (
                        <label
                          key={scope}
                          className={cn(
                            'flex cursor-pointer gap-3 rounded-md border p-3 text-sm has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50',
                            field.value === scope && 'border-primary bg-accent/50',
                          )}
                        >
                          <input
                            type="radio"
                            name={field.name}
                            value={scope}
                            checked={field.value === scope}
                            onChange={() => field.onChange(scope)}
                            className="mt-1 accent-primary"
                          />
                          <span className="grid gap-0.5">
                            <span className="font-medium">{MCP_SCOPE_LABELS[scope]}</span>
                            <span className="text-muted-foreground">
                              {MCP_SCOPE_DESCRIPTIONS[scope]}
                            </span>
                          </span>
                        </label>
                      ))}
                    </div>
                  )}
                />
              </fieldset>
              <fieldset className="grid gap-2">
                <legend className="mb-1 text-sm font-medium">
                  Projects{' '}
                  <span className="font-normal text-muted-foreground">
                    (none ticked: all your projects)
                  </span>
                </legend>
                {projects.isPending ? (
                  <Skeleton className="h-16 w-full" />
                ) : (
                  <Controller
                    control={control}
                    name="projectIds"
                    render={({ field }) => (
                      <ul className="grid max-h-40 gap-2 overflow-y-auto">
                        {(projects.data ?? []).map((project) => {
                          const checked = field.value?.includes(project.id) ?? false;
                          return (
                            <li key={project.id}>
                              <label className="flex cursor-pointer items-center gap-2 text-sm">
                                <Checkbox
                                  checked={checked}
                                  onCheckedChange={(value) =>
                                    field.onChange(
                                      value
                                        ? [...(field.value ?? []), project.id]
                                        : (field.value ?? []).filter((id) => id !== project.id),
                                    )
                                  }
                                />
                                {project.name}
                                <span className="text-xs text-muted-foreground">
                                  {project.workspace.name}
                                </span>
                              </label>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  />
                )}
              </fieldset>
            </form>
            <DialogFooter>
              <Button variant="outline" onClick={close}>
                Cancel
              </Button>
              <Button type="submit" form={formId} disabled={isSubmitting}>
                {isSubmitting ? <Loader2 className="animate-spin" /> : <KeyRound />}
                Create token
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function TokenActivity({ tokenId }: { tokenId: string }) {
  const { dateTime } = useFormatters();
  const calls = useQuery({
    queryKey: tokenKeys.calls(tokenId),
    queryFn: () =>
      api<{ calls: McpCallDto[] }>(`/me/mcp-tokens/${tokenId}/calls`).then((res) => res.calls),
  });
  if (calls.isPending) return <Skeleton className="h-12 w-full" />;
  if (calls.isError) return <ErrorState error={calls.error} onRetry={() => void calls.refetch()} />;
  if (calls.data.length === 0)
    return <p className="text-sm text-muted-foreground">Not used yet.</p>;
  return (
    <ul className="grid gap-1 font-mono text-xs" aria-label="Recent calls">
      {calls.data.map((call, index) => (
        <li key={`${call.at}-${index}`} className="flex flex-wrap gap-x-3">
          <span className="text-muted-foreground">{dateTime(call.at)}</span>
          <span>
            {call.method} {call.path}
          </span>
          <span className={call.status >= 400 ? 'text-destructive' : 'text-success'}>
            {call.status}
          </span>
        </li>
      ))}
    </ul>
  );
}

/**
 * Personal access tokens for the MCP server (Claude Desktop, VS Code, Cursor). Shown once,
 * stored as a fingerprint, read-only or read-write, 30 days, revocable, every call recorded.
 */
export function McpTokensCard() {
  const tokens = useTokens();
  const queryClient = useQueryClient();
  const { date, dateTime } = useFormatters();
  const [creating, setCreating] = useState(false);
  const [revoking, setRevoking] = useState<McpTokenDto | null>(null);
  const [open, setOpen] = useState<string | null>(null);

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Bot className="size-5" aria-hidden="true" /> AI assistants (MCP)
        </CardTitle>
        <CardDescription>
          Let Claude Desktop, VS Code or Cursor read your projects, move cards or write daily
          reports for you. A token acts as you, only within your role, and every call is recorded
          here.
        </CardDescription>
      </CardHeader>
      <CardContent className="grid gap-4">
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />
          Tokens can never change your account, password, invites or settings. Changing your
          password ends them all.
        </p>
        <Button className="justify-self-start" onClick={() => setCreating(true)}>
          <KeyRound /> Create a token
        </Button>
        {tokens.isPending ? (
          <Skeleton className="h-20 w-full" />
        ) : tokens.isError ? (
          <ErrorState error={tokens.error} onRetry={() => void tokens.refetch()} />
        ) : tokens.data.length === 0 ? (
          <EmptyState
            icon={KeyRound}
            title="No tokens yet"
            description="Create one when you want an AI assistant to work with Teevrakarya."
          />
        ) : (
          <ul className="grid gap-3">
            {tokens.data.map((token) => (
              <li key={token.id} className="grid gap-3 rounded-lg border p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="grid gap-1">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      {token.name}
                      <Badge variant={token.scope === 'write' ? 'default' : 'secondary'}>
                        {MCP_SCOPE_LABELS[token.scope]}
                      </Badge>
                      {token.status !== 'active' ? (
                        <Badge variant="outline">
                          {token.status === 'revoked' ? 'Revoked' : 'Expired'}
                        </Badge>
                      ) : null}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      <code className="font-mono">{token.hint}</code> ·{' '}
                      {token.projects.length
                        ? token.projects.map((p) => p.name).join(', ')
                        : 'All your projects'}{' '}
                      · created {date(token.createdAt)} ·{' '}
                      {token.status === 'active'
                        ? `expires ${date(token.expiresAt)}`
                        : token.revokedAt
                          ? `revoked ${date(token.revokedAt)}`
                          : 'expired'}{' '}
                      ·{' '}
                      {token.lastUsedAt ? `last used ${dateTime(token.lastUsedAt)}` : 'never used'}
                    </p>
                  </div>
                  <div className="flex gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-expanded={open === token.id}
                      onClick={() => setOpen((id) => (id === token.id ? null : token.id))}
                    >
                      Activity
                    </Button>
                    {token.status === 'active' ? (
                      <Button size="sm" variant="outline" onClick={() => setRevoking(token)}>
                        Revoke
                      </Button>
                    ) : null}
                  </div>
                </div>
                {open === token.id ? <TokenActivity tokenId={token.id} /> : null}
              </li>
            ))}
          </ul>
        )}
      </CardContent>
      <CreateTokenDialog open={creating} onOpenChange={setCreating} />
      <ConfirmDialog
        open={revoking !== null}
        onOpenChange={(next) => !next && setRevoking(null)}
        title={`Revoke “${revoking?.name ?? ''}”?`}
        description="Any assistant using it stops working at once. You can create a new token any time."
        confirmLabel="Revoke"
        destructive
        onConfirm={async () => {
          if (!revoking) return;
          await api(`/me/mcp-tokens/${revoking.id}`, { method: 'DELETE' });
          await queryClient.invalidateQueries({ queryKey: tokenKeys.all });
          toast.success('Token revoked.');
        }}
      />
    </Card>
  );
}
