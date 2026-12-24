import {
  PROJECT_ROLE_LABELS,
  canReadComment,
  canViewRequest,
  type CommentDto,
  type CommentVisibility,
  type PersonRef,
  type RequestDto,
} from '@teevrakarya/shared';
import { Loader2, Lock, MessageSquareReply, Pencil, Send, Trash2 } from 'lucide-react';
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
import { useProjectContext } from '../projects/project-context';
import { useProjectMembers } from '../projects/queries';
import { keptMentions, mentionParts, releaseShots, type PickedShot } from './mention-utils';
import { MentionTextarea, type MentionCandidate } from './MentionTextarea';
import {
  useAddComment,
  useAttachScreenshots,
  useComments,
  useDeleteComment,
  useEditComment,
  useReleaseAttachment,
} from './queries';
import { CommentScreenshots, ScreenshotPicker } from './Screenshots';

/** People who could read a comment with this visibility on this request (the server checks again). */
function useMentionCandidates(
  projectId: string,
  request: RequestDto,
  visibility: CommentVisibility,
): MentionCandidate[] {
  const members = useProjectMembers(projectId);
  return (members.data ?? [])
    .filter(
      (member) =>
        !member.isYou &&
        canReadComment(member.role, visibility) &&
        canViewRequest(member.role, request.internal),
    )
    .map((member) => ({
      id: member.userId,
      name: member.name,
      detail: PROJECT_ROLE_LABELS[member.role],
    }));
}

function CommentBody({ comment }: { comment: CommentDto }) {
  return (
    <p className="mt-1 text-sm wrap-break-word whitespace-pre-wrap">
      {mentionParts(comment.body, comment.mentions).map((part, index) =>
        part.person ? (
          <span
            key={index}
            className="rounded-sm bg-accent px-0.5 font-medium text-accent-foreground"
          >
            {part.text}
          </span>
        ) : (
          <span key={index}>{part.text}</span>
        ),
      )}
    </p>
  );
}

/** Writes a comment or a reply, with @mentions and up to three screenshots. */
function CommentComposer({
  projectId,
  request,
  visibility,
  parentId,
  onDone,
  autoFocus,
}: {
  projectId: string;
  request: RequestDto;
  visibility: CommentVisibility;
  parentId?: string;
  onDone?: () => void;
  autoFocus?: boolean;
}) {
  const add = useAddComment(projectId, request.key);
  const attach = useAttachScreenshots(projectId, request.key);
  const candidates = useMentionCandidates(projectId, request, visibility);
  const [draft, setDraft] = useState('');
  const [picked, setPicked] = useState<PersonRef[]>([]);
  const [shots, setShots] = useState<PickedShot[]>([]);
  const sending = add.isPending || attach.isPending;
  const label = parentId ? 'Reply' : visibility === 'team' ? 'Team-only comment' : 'Comment';

  async function send() {
    const body = draft.trim();
    if (!body || sending) return;
    try {
      const { comment } = await add.mutateAsync({
        body,
        visibility,
        ...(parentId ? { parentId } : {}),
        mentions: keptMentions(body, picked),
      });
      setDraft('');
      setPicked([]);
      const files = shots.map((shot) => shot.file);
      releaseShots(shots);
      setShots([]);
      onDone?.();
      if (files.length) {
        try {
          await attach.mutateAsync({ commentId: comment.id, files });
        } catch (error) {
          toast.error(
            `Your comment was sent, but the screenshots were not: ${errorMessage(error)}`,
          );
        }
      }
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  return (
    <div className="grid gap-2">
      <MentionTextarea
        value={draft}
        onValueChange={setDraft}
        candidates={candidates}
        onMention={(person) =>
          setPicked((list) => (list.some((p) => p.id === person.id) ? list : [...list, person]))
        }
        onKeyDown={(event) => {
          if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void send();
        }}
        rows={parentId ? 2 : 3}
        maxLength={5000}
        autoFocus={autoFocus}
        placeholder={
          parentId
            ? 'Write a reply… Type @ to mention someone.'
            : visibility === 'team'
              ? 'Write a note for the team… Type @ to mention someone.'
              : 'Write a comment… Type @ to mention someone.'
        }
        aria-label={label}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <ScreenshotPicker value={shots} onChange={setShots} disabled={sending} />
        <div className="flex items-center gap-2">
          <span className="hidden text-xs text-muted-foreground sm:inline">
            Ctrl + Enter to send
          </span>
          {onDone ? (
            <Button size="sm" variant="ghost" onClick={onDone}>
              Cancel
            </Button>
          ) : null}
          <Button size="sm" onClick={() => void send()} disabled={sending || !draft.trim()}>
            {sending ? <Loader2 className="animate-spin" /> : <Send />}
            {parentId ? 'Reply' : 'Send'}
          </Button>
        </div>
      </div>
    </div>
  );
}

function CommentItem({
  projectId,
  request,
  comment,
  canRelease,
  onDelete,
  onReply,
}: {
  projectId: string;
  request: RequestDto;
  comment: CommentDto;
  canRelease: boolean;
  onDelete: () => void;
  onReply?: () => void;
}) {
  const { dateTime } = useFormatters();
  const edit = useEditComment(projectId, request.key);
  const attach = useAttachScreenshots(projectId, request.key);
  const release = useReleaseAttachment(projectId, request.key);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(comment.body);
  const [shots, setShots] = useState<PickedShot[]>([]);
  const name = comment.author?.name ?? 'Deleted user';

  async function save() {
    if (!draft.trim()) return;
    try {
      await edit.mutateAsync({ commentId: comment.id, body: draft.trim() });
      setEditing(false);
    } catch (error) {
      toast.error(errorMessage(error));
    }
  }

  async function upload(next: PickedShot[]) {
    if (next.length === 0) return;
    try {
      await attach.mutateAsync({ commentId: comment.id, files: next.map((shot) => shot.file) });
    } catch (error) {
      toast.error(errorMessage(error));
    } finally {
      releaseShots(next);
      setShots([]);
    }
  }

  return (
    <div className="flex gap-3">
      <UserAvatar name={name} className={comment.parentId ? 'size-7' : 'size-8'} />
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
              <Button
                size="sm"
                onClick={() => void save()}
                disabled={edit.isPending || !draft.trim()}
              >
                {edit.isPending ? <Loader2 className="animate-spin" /> : null}
                Save
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : (
          <>
            <CommentBody comment={comment} />
            <CommentScreenshots
              attachments={comment.attachments}
              canRelease={canRelease}
              onRelease={(uploadId) => release.mutateAsync({ commentId: comment.id, uploadId })}
            />
          </>
        )}
        {!comment.deleted && !editing ? (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {onReply ? (
              <Button size="xs" variant="ghost" onClick={onReply}>
                <MessageSquareReply /> Reply
              </Button>
            ) : null}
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
            {comment.canAttach ? (
              attach.isPending ? (
                <span className="flex items-center gap-1 px-2 text-xs text-muted-foreground">
                  <Loader2 className="size-3 animate-spin" aria-hidden="true" /> Uploading…
                </span>
              ) : (
                <ScreenshotPicker
                  value={shots}
                  size="xs"
                  max={3 - comment.attachments.length}
                  onChange={(next) => {
                    setShots(next);
                    void upload(next);
                  }}
                />
              )
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/**
 * Shared comments for everyone; team-only comments exist only for team roles (the API never sends
 * them to clients). One level of replies, @mentions and screenshots.
 */
export function CommentsPanel({ projectId, request }: { projectId: string; request: RequestDto }) {
  const { project } = useProjectContext();
  const comments = useComments(projectId, request.key);
  const remove = useDeleteComment(projectId, request.key);
  const [tab, setTab] = useState<CommentVisibility>('shared');
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<CommentDto | null>(null);

  const canWrite = tab === 'team' ? request.can.commentTeam : request.can.commentShared;
  const canRelease = project.permissions.includes('comment.moderate');
  const all = comments.data ?? [];
  const inTab = all.filter((comment) => comment.visibility === tab);
  const threads = inTab.filter((comment) => !comment.parentId);
  const repliesOf = (id: string) => inTab.filter((comment) => comment.parentId === id);
  const countOf = (visibility: CommentVisibility) =>
    all.filter((comment) => comment.visibility === visibility && !comment.deleted).length;

  return (
    <section aria-labelledby="comments-heading" className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="comments-heading" className="font-semibold">
          Comments
        </h3>
        {request.can.commentTeam ? (
          <Tabs
            value={tab}
            onValueChange={(value) => {
              setTab(value as CommentVisibility);
              setReplyTo(null);
            }}
          >
            <TabsList>
              <TabsTrigger value="shared">Shared ({countOf('shared')})</TabsTrigger>
              <TabsTrigger value="team">
                <Lock aria-hidden="true" /> Team only ({countOf('team')})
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
      ) : threads.length === 0 ? (
        <p className="text-sm text-muted-foreground">No comments yet.</p>
      ) : (
        <ul className="grid gap-5">
          {threads.map((thread) => {
            const replies = repliesOf(thread.id);
            return (
              <li key={thread.id} className="grid gap-3">
                <CommentItem
                  projectId={projectId}
                  request={request}
                  comment={thread}
                  canRelease={canRelease}
                  onDelete={() => setDeleting(thread)}
                  {...(canWrite && !thread.deleted
                    ? { onReply: () => setReplyTo((id) => (id === thread.id ? null : thread.id)) }
                    : {})}
                />
                {replies.length || replyTo === thread.id ? (
                  <ul className="ml-4 grid gap-3 border-l pl-4 sm:ml-11" aria-label="Replies">
                    {replies.map((reply) => (
                      <li key={reply.id}>
                        <CommentItem
                          projectId={projectId}
                          request={request}
                          comment={reply}
                          canRelease={canRelease}
                          onDelete={() => setDeleting(reply)}
                        />
                      </li>
                    ))}
                    {replyTo === thread.id ? (
                      <li>
                        <CommentComposer
                          projectId={projectId}
                          request={request}
                          visibility={thread.visibility}
                          parentId={thread.id}
                          onDone={() => setReplyTo(null)}
                          autoFocus
                        />
                      </li>
                    ) : null}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}

      {canWrite ? (
        <CommentComposer key={tab} projectId={projectId} request={request} visibility={tab} />
      ) : null}

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Remove this comment?"
        description="Its text and screenshots are erased for everyone. A note shows that a comment was removed."
        confirmLabel="Remove"
        destructive
        onConfirm={async () => {
          if (deleting) await remove.mutateAsync(deleting.id);
        }}
      />
    </section>
  );
}
