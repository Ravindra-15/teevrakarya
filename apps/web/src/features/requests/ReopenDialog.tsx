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
import { useMoveRequest } from './queries';

/** Reopening sends finished work back to the team, so the client owner says what needs another look. */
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
  const [reason, setReason] = useState('');
  const valid = reason.trim().length > 0;

  function close() {
    setReason('');
    onClose();
  }

  return (
    <Dialog open={request !== null} onOpenChange={(open) => !open && close()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Reopen {request?.key}?</DialogTitle>
          <DialogDescription>
            It goes back to In progress, with your note as a comment for the team.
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
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button
            disabled={!valid || move.isPending}
            onClick={() => {
              if (!request) return;
              move.mutate(
                {
                  key: request.key,
                  version: request.version,
                  status: 'in_progress',
                  comment: reason.trim(),
                },
                {
                  onSuccess: () => {
                    toast.success(`${request.key} was reopened.`);
                    close();
                  },
                },
              );
            }}
          >
            {move.isPending ? <Loader2 className="animate-spin" /> : null}
            Reopen
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
