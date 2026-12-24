import type { RequestDto } from '@teevrakarya/shared';
import { Loader2 } from 'lucide-react';
import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { errorMessage } from '@/lib/errors';
import { releaseShots, type PickedShot } from './mention-utils';
import { useAttachScreenshots, useMoveRequest } from './queries';
import { ScreenshotPicker } from './Screenshots';

/**
 * Reopening sends finished work back to the team, so the client owner says what needs another
 * look, and can show it with up to three screenshots.
 */
export function ReopenDialog({
  projectId,
  request,
  onClose,
}: {
  projectId: string;
  request: RequestDto | null;
  onClose: () => void;
}) {
  const move = useMoveRequest(projectId);
  const attach = useAttachScreenshots(projectId, request?.key ?? '');
  const [reason, setReason] = useState('');
  const [shots, setShots] = useState<PickedShot[]>([]);
  const valid = reason.trim().length > 0;
  const busy = move.isPending || attach.isPending;

  function close() {
    setReason('');
    releaseShots(shots);
    setShots([]);
    onClose();
  }

  async function reopen() {
    if (!request) return;
    try {
      const { commentId } = await move.mutateAsync({
        key: request.key,
        version: request.version,
        status: 'in_progress',
        comment: reason.trim(),
      });
      if (commentId && shots.length) {
        try {
          await attach.mutateAsync({ commentId, files: shots.map((shot) => shot.file) });
        } catch (error) {
          toast.error(`Reopened, but the screenshots were not added: ${errorMessage(error)}`);
        }
      }
      toast.success(`${request.key} was reopened.`);
      close();
    } catch {
      // useMoveRequest already showed the error.
    }
  }

  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && !busy && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reopen {request?.key}?</DialogTitle>
          <DialogDescription>
            It goes back to In progress, with your note (and screenshots) as a comment for the team.
          </DialogDescription>
        </DialogHeader>
        <label className="grid gap-2 text-sm font-medium">
          What needs another look?
          <Textarea
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={4}
            maxLength={5000}
            placeholder="The search box still loses focus on mobile."
          />
        </label>
        <div className="grid gap-1">
          <ScreenshotPicker value={shots} onChange={setShots} disabled={busy} />
          <p className="text-xs text-muted-foreground">
            Screenshots are checked first: anything that looks like an invoice or bank details stays
            with the project manager.
          </p>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button disabled={!valid || busy} onClick={() => void reopen()}>
            {busy ? <Loader2 className="animate-spin" /> : null}
            Reopen
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Accepting closes the work; the client owner may leave a note for the team. */
export function AcceptDialog({
  projectId,
  request,
  onClose,
}: {
  projectId: string;
  request: RequestDto | null;
  onClose: () => void;
}) {
  const move = useMoveRequest(projectId);
  const [note, setNote] = useState('');

  function close() {
    setNote('');
    onClose();
  }

  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && !move.isPending && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Accept {request?.key}?</DialogTitle>
          <DialogDescription>
            This confirms the work is done as you asked. You can still reopen it later.
          </DialogDescription>
        </DialogHeader>
        <label className="grid gap-2 text-sm font-medium">
          <span>
            A note for the team{' '}
            <span className="font-normal text-muted-foreground">(optional)</span>
          </span>
          <Textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={3}
            maxLength={5000}
            placeholder="Works well on my phone, thank you!"
          />
        </label>
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={move.isPending}>
            Cancel
          </Button>
          <Button
            disabled={move.isPending}
            onClick={() => {
              if (!request) return;
              move.mutate(
                {
                  key: request.key,
                  version: request.version,
                  status: 'client_accepted',
                  ...(note.trim() ? { comment: note.trim() } : {}),
                },
                {
                  onSuccess: () => {
                    toast.success(`${request.key} was accepted.`);
                    close();
                  },
                },
              );
            }}
          >
            {move.isPending ? <Loader2 className="animate-spin" /> : null}
            Accept
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
