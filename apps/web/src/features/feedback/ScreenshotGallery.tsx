import {
  SENSITIVE_REASON_LABELS,
  type FeedbackDto,
  type FeedbackUploadDto,
} from '@teevrakarya/shared';
import { useQueryClient } from '@tanstack/react-query';
import { ShieldAlert, ShieldCheck, Trash2 } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { ConfirmDialog } from '@/components/common/ConfirmDialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { feedbackKeys, useDeleteUpload, useReleaseUpload } from './queries';

const sizeLabel = (bytes: number) =>
  bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.ceil(bytes / 1024)} KB`;

/**
 * Screenshots through short-lived signed links. Held-back files (possible invoices or bank
 * documents) reach project managers only, with release and delete actions.
 */
export function ScreenshotGallery({
  projectId,
  feedback,
}: {
  projectId: string;
  feedback: FeedbackDto;
}) {
  const queryClient = useQueryClient();
  const remove = useDeleteUpload(projectId, feedback.id);
  const release = useReleaseUpload(projectId, feedback.id);
  const [viewing, setViewing] = useState<FeedbackUploadDto | null>(null);
  const [deleting, setDeleting] = useState<FeedbackUploadDto | null>(null);
  const refreshed = useRef(new Set<string>());

  // Links expire after about an hour: fetch fresh ones once if an image fails to load.
  function onImageError(upload: FeedbackUploadDto) {
    if (refreshed.current.has(upload.id)) return;
    refreshed.current.add(upload.id);
    void queryClient.invalidateQueries({ queryKey: feedbackKeys.detail(projectId, feedback.id) });
  }

  if (feedback.uploads.length === 0 && feedback.heldBackCount === 0) return null;

  return (
    <section aria-labelledby="screenshots" className="grid gap-3">
      <h2 id="screenshots" className="text-lg font-semibold">
        Screenshots
      </h2>
      {feedback.heldBackCount > 0 ? (
        <p className="flex gap-2 rounded-md bg-muted px-3 py-2 text-sm text-muted-foreground">
          <ShieldAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          {feedback.heldBackCount === 1
            ? 'One screenshot looked like an invoice or bank document, so only your project manager can see it.'
            : `${feedback.heldBackCount} screenshots looked like invoices or bank documents, so only your project manager can see them.`}
        </p>
      ) : null}
      {feedback.uploads.length ? (
        <ul className="grid grid-cols-2 gap-3">
          {feedback.uploads.map((upload) => (
            <li key={upload.id} className="grid gap-2">
              <button
                type="button"
                onClick={() => setViewing(upload)}
                className="overflow-hidden rounded-lg border bg-muted/60 focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
                aria-label={`View ${upload.name}`}
              >
                <img
                  src={upload.url}
                  alt=""
                  loading="lazy"
                  width={upload.width}
                  height={upload.height}
                  onError={() => onImageError(upload)}
                  className="aspect-video w-full object-contain"
                />
              </button>
              <div className="grid min-w-0 gap-1.5">
                <p className="truncate text-sm" title={upload.name}>
                  {upload.name}{' '}
                  <span className="text-xs text-muted-foreground">{sizeLabel(upload.bytes)}</span>
                </p>
                {upload.held ? (
                  <p className="flex gap-1.5 rounded-md bg-warning-soft px-2 py-1.5 text-xs leading-snug">
                    <ShieldAlert className="mt-px size-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      Held back:{' '}
                      {upload.heldReasons
                        .map((reason) => SENSITIVE_REASON_LABELS[reason])
                        .join(', ')}
                    </span>
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-1">
                  {upload.held && feedback.can.moderate ? (
                    <Button
                      size="xs"
                      variant="outline"
                      disabled={release.isPending}
                      onClick={() =>
                        release.mutate(upload.id, {
                          onSuccess: () =>
                            toast.success('Released. Everyone on the feedback can see it now.'),
                        })
                      }
                    >
                      <ShieldCheck /> Release
                    </Button>
                  ) : null}
                  {feedback.can.delete ? (
                    <Button size="xs" variant="ghost" onClick={() => setDeleting(upload)}>
                      <Trash2 /> Delete
                    </Button>
                  ) : null}
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : null}

      <Dialog open={Boolean(viewing)} onOpenChange={(open) => !open && setViewing(null)}>
        <DialogContent className="max-w-5xl p-3 sm:p-4">
          <DialogTitle className="truncate pr-8 text-base">{viewing?.name}</DialogTitle>
          <DialogDescription className="sr-only">Full-size screenshot</DialogDescription>
          {viewing ? (
            <img
              src={viewing.url}
              alt={viewing.name}
              className="max-h-[75vh] w-full rounded-md object-contain"
            />
          ) : null}
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={Boolean(deleting)}
        onOpenChange={(open) => !open && setDeleting(null)}
        title="Delete this screenshot?"
        description="It is removed from storage for good. Requests already created stay as they are."
        confirmLabel="Delete screenshot"
        destructive
        onConfirm={async () => {
          if (!deleting) return;
          await remove.mutateAsync(deleting.id);
          toast.success('Screenshot deleted.');
        }}
      />
    </section>
  );
}
