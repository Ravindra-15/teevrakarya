import {
  PROJECT_ROLE_LABELS,
  type CommentDto,
  type CommentVisibility,
  type RequestDto,
} from '@teevrakarya/shared';
import { Loader2, Lock, Pencil, Send, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { ErrorState } from '@/components/common/States';
import { UserAvatar } from '@/components/common/UserAvatar';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { useFormatters } from '@/hooks/use-formatters';
import { errorMessage } from '@/lib/errors';
import { useAddComment, useComments, useDeleteComment, useEditComment } from './queries';

function CommentItem({
  comment,
  onEdit,
  onDelete,
}: {
  comment: CommentDto;
  onEdit: (body: string) => Promise<unknown>;
  onDelete: () => void;
}) {
  const { dateTime } = useFormatters();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.body);
  const [saving, setSaving] = useState(false);
  const name = comment.author?.name ?? 'Deleted user';

  async function save() {
    if (!draft.trim()) return;
    setSaving(true);
    try {
      await onEdit(draft.trim());
      setEditing(false);
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <li className="flex gap-3">
      <UserAvatar name={name} className="size-8" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-baseline gap-x-2 text-sm">
          <span className="font-medium">{name}</span>
          {comment.author?.role ? (
            <span className="text-xs text-muted-foreground">
              {PROJECT_ROLE_LABELS[comment.author.role]}
            </span>
          ) : null}
          <span className="text-xs text-muted-foreground">
            {dateTime(comment.createdAt)}
            {comment.editedAt ? ' · edited' : ''}
          </span>
        </p>
        {comment.deleted ? (
          <p className="mt-1 text-sm text-muted-foreground italic">This comment was removed.</p>
        ) : editing ? (
          <div className="mt-2 grid gap-2">
            <Textarea
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              rows={3}
              maxLength={5000}
              aria-label="Edit comment"
            />
            <div className="flex gap-2">
              <Button size="sm" onClick={() => void save()} disabled={saving || !draft.trim()}>
                {saving ? <Loader2 className="animate-spin" /> : null}
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <p className="mt-1 text-sm wrap-break-word whitespace-pre-wrap">{comment.body}</p>
        )}
        {!comment.deleted && !editing && (comment.canEdit || comment.canDelete) ? (
          <div className="mt-1 flex gap-1">
            {comment.canEdit ? (
              <Button
                size="xs"
                variant="ghost"
                onClick={() => {
                  setDraft(comment.body);
                  setEditing(true);
                }}
              >
                <Pencil /> Edit
              </Button>
            ) : null}
            {comment.canDelete ? (
              <Button size="xs" variant="ghost" onClick={onDelete}>
                <Trash2 /> Remove
              </Button>
            ) : null}
          </div>
        ) : null}
      </div>
    </li>
  );
}

/** Shared comments for everyone; team-only comments only exist for team roles (the API never sends them to clients). */
export function CommentsPanel({ projectId, request }: { projectId: string; request: RequestDto }) {
  const comments = useComments(projectId, request.key);
  const add = useAddComment(projectId, request.key);
  const edit = useEditComment(projectId, request.key);
  const remove = useDeleteComment(projectId, request.key);
  const [tab, setTab] = useState<CommentVisibility>('shared');
  const [draft, setDraft] = useState('');
  const [deleting, setDeleting] = useState<CommentDto | null>(null);

  const canWrite = tab === 'team' ? request.can.commentTeam : request.can.commentShared;
  const all = comments.data ?? [];
  const visible = all.filter((comment) => comment.visibility === tab);
  const teamCount = all.filter(
    (comment) => comment.visibility === 'team' && !comment.deleted,
  ).length;
  const sharedCount = all.filter(
    (comment) => comment.visibility === 'shared' && !comment.deleted,
  ).length;

  function send() {
    const body = draft.trim();
    if (!body) return;
    add.mutate(
      { body, visibility: tab },
      {
        onSuccess: () => setDraft(''),
        onError: (error) => toast.error(errorMessage(error)),
      },
    );
  }

  return (
    <section aria-labelledby="comments-heading" className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="comments-heading" className="font-semibold">
          Comments
        </h3>
        {request.can.commentTeam ? (
          <Tabs value={tab} onValueChange={(value) => setTab(value as CommentVisibility)}>
            <TabsList>
              <TabsTrigger value="shared">Shared ({sharedCount})</TabsTrigger>
              <TabsTrigger value="team">
                <Lock aria-hidden="true" /> Team only ({teamCount})
              </TabsTrigger>
            </TabsList>
          </Tabs>
        ) : null}
      </div>

      {tab === 'team' ? (
        <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
          Only the team sees these comments. Clients never receive them.
        </p>
      ) : null}

      {comments.isPending ? (
        <div className="grid gap-3" role="status" aria-label="Loading comments">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      ) : comments.isError ? (
        <ErrorState error={comments.error} onRetry={() => void comments.refetch()} />
      ) : visible.length === 0 ? (
        <p className="text-sm text-muted-foreground">No comments yet.</p>
      ) : (
        <ul className="grid gap-4">
          {visible.map((comment) => (
            <CommentItem
              key={comment.id}
              comment={comment}
              onEdit={(body) => edit.mutateAsync({ commentId: comment.id, body })}
              onDelete={() => setDeleting(comment)}
            />
          ))}
        </ul>
      )}

      {canWrite ? (
        <div className="grid gap-2">
          <Textarea
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) send();
            }}
            rows={3}
            maxLength={5000}
            placeholder={tab === 'team' ? 'Write a note for the team…' : 'Write a comment…'}
            aria-label={tab === 'team' ? 'Team-only comment' : 'Comment'}
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs text-muted-foreground">Ctrl + Enter to send</span>
            <Button size="sm" onClick={send} disabled={add.isPending || !draft.trim()}>
              {add.isPending ? <Loader2 className="animate-spin" /> : <Send />}
              Send
            </Button>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Remove this comment?"
        description="Its text is erased for everyone. A note shows that a comment was removed."
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          if (deleting) await remove.mutateAsync(deleting.id);
        }}
      />
    </section>
  );
}
