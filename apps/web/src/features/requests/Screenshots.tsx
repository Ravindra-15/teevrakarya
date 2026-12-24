import {
  ALLOWED_UPLOAD_TYPES,
  MAX_COMMENT_ATTACHMENTS,
  type AttachmentDto,
} from '@teevrakarya/shared';
import { ImagePlus, Loader2, ShieldAlert, X } from 'lucide-react';
import { useEffect, useId, useRef } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { releaseShots, screenshotProblem, type PickedShot } from './mention-utils';

/** Picks up to `max` screenshots (PNG, JPEG or WebP, 5 MB each), with small previews. */
export function ScreenshotPicker({
  value,
  onChange,
  max = MAX_COMMENT_ATTACHMENTS,
  disabled,
  size = 'sm',
}: {
  value: PickedShot[];
  onChange: (shots: PickedShot[]) => void;
  max?: number;
  disabled?: boolean;
  size?: 'sm' | 'xs';
}) {
  const inputId = useId();
  const input = useRef<HTMLInputElement>(null);
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);
  // Previews are object URLs: free them when the picker goes away.
  useEffect(() => () => releaseShots(latest.current), []);

  function add(files: FileList | null) {
    const picked: PickedShot[] = [];
    for (const file of Array.from(files ?? [])) {
      const problem = screenshotProblem(file);
      if (problem) {
        toast.error(problem);
        continue;
      }
      if (value.length + picked.length >= max) {
        toast.error(`Attach up to ${max} screenshots.`);
        break;
      }
      picked.push({ file, preview: URL.createObjectURL(file) });
    }
    if (picked.length) onChange([...value, ...picked]);
    if (input.current) input.current.value = '';
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {value.map((shot, index) => (
        <div key={shot.preview} className="relative">
          <img
            src={shot.preview}
            alt={`Screenshot ${index + 1}: ${shot.file.name}`}
            className="size-14 rounded-md border object-cover"
          />
          <button
            type="button"
            className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full border bg-background shadow-xs hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
            aria-label={`Remove ${shot.file.name}`}
            onClick={() => {
              releaseShots([shot]);
              onChange(value.filter((item) => item !== shot));
            }}
          >
            <X className="size-3" aria-hidden="true" />
          </button>
        </div>
      ))}
      {value.length < max ? (
        <>
          <input
            ref={input}
            id={inputId}
            type="file"
            accept={ALLOWED_UPLOAD_TYPES.join(',')}
            multiple
            className="sr-only"
            tabIndex={-1}
            onChange={(event) => add(event.target.files)}
          />
          <Button
            type="button"
            size={size}
            variant="ghost"
            disabled={disabled}
            onClick={() => input.current?.click()}
          >
            <ImagePlus /> {value.length ? 'Add more' : 'Add screenshots'}
          </Button>
        </>
      ) : null}
    </div>
  );
}

/** A comment's screenshots as this viewer may see them. */
export function CommentScreenshots({
  attachments,
  canRelease,
  onRelease,
}: {
  attachments: AttachmentDto[];
  canRelease: boolean;
  onRelease: (uploadId: string) => Promise<unknown>;
}) {
  if (attachments.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-2" aria-label="Screenshots">
      {attachments.map((attachment) => (
        <li key={attachment.id} className="grid w-28 gap-1">
          {attachment.url ? (
            <a
              href={attachment.url}
              target="_blank"
              rel="noopener noreferrer"
              className="block overflow-hidden rounded-md border focus-visible:ring-[3px] focus-visible:ring-ring/50 focus-visible:outline-none"
              title={`Open ${attachment.name}`}
            >
              <img
                src={attachment.url}
                alt={attachment.name}
                loading="lazy"
                className="aspect-video w-full bg-muted object-cover"
              />
            </a>
          ) : (
            <div className="grid aspect-video place-items-center rounded-md border border-dashed bg-muted/50 p-1 text-center text-[11px] text-muted-foreground">
              {attachment.status === 'checking' ? 'Being checked' : 'Held back'}
            </div>
          )}
          {attachment.status === 'checking' ? (
            <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
              <Loader2
                className="size-3 animate-spin motion-reduce:animate-none"
                aria-hidden="true"
              />
              Checking…
            </span>
          ) : attachment.status === 'held' ? (
            <span className="grid gap-1 text-[11px] text-foreground">
              <span className="flex items-center gap-1">
                <ShieldAlert className="size-3 text-warning" aria-hidden="true" /> Looks like a
                financial document
              </span>
              {canRelease ? (
                <Button
                  size="xs"
                  variant="outline"
                  onClick={() =>
                    void onRelease(attachment.id).then(
                      () => toast.success('The screenshot is visible again.'),
                      (error: unknown) =>
                        toast.error(error instanceof Error ? error.message : 'Please try again.'),
                    )
                  }
                >
                  Not financial: show it
                </Button>
              ) : null}
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  );
}
