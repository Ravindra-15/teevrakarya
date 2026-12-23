import {
  ALLOWED_UPLOAD_TYPES,
  MAX_FEEDBACK_NOTES,
  MAX_UPLOADS_PER_FEEDBACK,
  MAX_UPLOAD_BYTES,
  formatDateOnly,
  type ProjectDto,
} from '@teevrakarya/shared';
import { ImagePlus, Loader2, Mic, MicOff, Send, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ClipboardEvent, type DragEvent } from 'react';
import { toast } from 'sonner';
import { FormAlert } from '@/components/common/FormAlert';
import { NativeSelect } from '@/components/common/NativeSelect';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useMeetings } from '@/features/requests/queries';
import { errorMessage, isApiError } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { useSubmitFeedback } from './queries';
import { SPEECH_LANGUAGES, useSpeechToText } from './use-speech';

interface Attachment {
  id: string;
  file: File;
  preview: string;
}

const ACCEPT = ALLOWED_UPLOAD_TYPES.join(',');
const MAX_MB = MAX_UPLOAD_BYTES / (1024 * 1024);

/** Why a file cannot be attached, or null when it can. The server checks again. */
function rejectReason(file: File): string | null {
  if (!(ALLOWED_UPLOAD_TYPES as readonly string[]).includes(file.type)) {
    return `“${file.name}” is not a PNG, JPEG or WebP image.`;
  }
  if (file.size > MAX_UPLOAD_BYTES) return `“${file.name}” is larger than ${MAX_MB} MB.`;
  return null;
}

/**
 * Notes (typed, pasted or spoken) plus screenshots (picked, dropped or pasted). Teevrakarya
 * reads them in the background and turns them into draft requests to check.
 */
export function FeedbackComposer({
  project,
  onSent,
}: {
  project: ProjectDto;
  onSent: (feedbackId: string) => void;
}) {
  const formId = useId();
  const submit = useSubmitFeedback(project.id);
  const meetings = useMeetings(project.id);
  const [notes, setNotes] = useState('');
  const [meetingId, setMeetingId] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [fileError, setFileError] = useState<string | null>(null);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [language, setLanguage] = useState<string>(SPEECH_LANGUAGES[0].code);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const previews = useRef(new Set<string>());

  const speech = useSpeechToText((text) =>
    setNotes((current) => {
      if (!text) return current;
      const separator = current && !current.endsWith('\n') ? ' ' : '';
      return `${current}${separator}${text}`.slice(0, MAX_FEEDBACK_NOTES);
    }),
  );

  // Free the image previews when the composer goes away.
  useEffect(() => {
    const urls = previews.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, []);

  function addFiles(files: File[]) {
    if (files.length === 0) return;
    const problems: string[] = [];
    const accepted: Attachment[] = [];
    for (const file of files) {
      const reason = rejectReason(file);
      if (reason) {
        problems.push(reason);
        continue;
      }
      if (attachments.length + accepted.length >= MAX_UPLOADS_PER_FEEDBACK) {
        problems.push(`You can attach up to ${MAX_UPLOADS_PER_FEEDBACK} screenshots.`);
        break;
      }
      const preview = URL.createObjectURL(file);
      previews.current.add(preview);
      accepted.push({ id: `${file.name}-${file.size}-${preview}`, file, preview });
    }
    setAttachments((current) => [...current, ...accepted]);
    setFileError(problems[0] ?? null);
  }

  function removeAttachment(id: string) {
    setAttachments((current) => {
      const removed = current.find((item) => item.id === id);
      if (removed) {
        URL.revokeObjectURL(removed.preview);
        previews.current.delete(removed.preview);
      }
      return current.filter((item) => item.id !== id);
    });
    setFileError(null);
  }

  function onPaste(event: ClipboardEvent) {
    const images = [...event.clipboardData.files].filter((file) => file.type.startsWith('image/'));
    if (images.length) {
      event.preventDefault();
      addFiles(images);
    }
  }

  function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    addFiles([...event.dataTransfer.files]);
  }

  async function send() {
    setFormError(null);
    const trimmed = notes.trim();
    if (attachments.length === 0 && trimmed.length < 3) {
      setNotesError('Write a few words or attach a screenshot.');
      return;
    }
    if (trimmed.length > MAX_FEEDBACK_NOTES) {
      setNotesError(`Keep notes under ${MAX_FEEDBACK_NOTES.toLocaleString('en-IN')} characters.`);
      return;
    }
    if (speech.listening) speech.stop();
    try {
      const feedback = await submit.mutateAsync({
        notes: trimmed,
        meetingId,
        files: attachments.map((item) => item.file),
      });
      toast.success('Feedback sent. We’re reading it now.');
      for (const item of attachments) URL.revokeObjectURL(item.preview);
      setAttachments([]);
      setNotes('');
      onSent(feedback.id);
    } catch (error) {
      if (isApiError(error, 'UNSUPPORTED_FILE') || isApiError(error, 'TOO_MANY_FILES')) {
        setFileError(errorMessage(error));
      } else if (isApiError(error, 'PAYLOAD_TOO_LARGE')) {
        setFileError(`Each screenshot must be ${MAX_MB} MB or smaller.`);
      } else {
        setFormError(errorMessage(error));
      }
    }
  }

  const notesId = `${formId}-notes`;
  const notesHint = `${formId}-notes-hint`;
  const notesErrorId = `${formId}-notes-error`;

  return (
    <form
      className="grid gap-5 rounded-xl border bg-card p-4 sm:p-6"
      aria-labelledby={`${formId}-title`}
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
      onPaste={onPaste}
    >
      <div className="grid gap-1">
        <h2 id={`${formId}-title`} className="text-lg font-semibold">
          Send feedback
        </h2>
        <p className="text-sm text-muted-foreground">
          Paste notes from a call or demo, speak them, or add screenshots. Teevrakarya turns them
          into draft requests for you to check.
        </p>
      </div>

      {formError ? <FormAlert>{formError}</FormAlert> : null}

      <div className="grid gap-2">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <Label htmlFor={notesId}>Notes</Label>
          {speech.supported ? (
            <div className="flex items-center gap-2">
              <NativeSelect
                aria-label="Voice language"
                value={language}
                onChange={(event) => setLanguage(event.target.value)}
                disabled={speech.listening}
                className="w-40"
              >
                {SPEECH_LANGUAGES.map((option) => (
                  <option key={option.code} value={option.code}>
                    {option.label}
                  </option>
                ))}
              </NativeSelect>
              <Button
                type="button"
                variant={speech.listening ? 'destructive' : 'outline'}
                size="sm"
                aria-pressed={speech.listening}
                onClick={() => (speech.listening ? speech.stop() : speech.start(language))}
              >
                {speech.listening ? <MicOff /> : <Mic />}
                {speech.listening ? 'Stop' : 'Speak'}
              </Button>
            </div>
          ) : null}
        </div>
        <Textarea
          id={notesId}
          value={notes}
          onChange={(event) => {
            setNotes(event.target.value);
            setNotesError(null);
          }}
          rows={7}
          className="min-h-40"
          maxLength={MAX_FEEDBACK_NOTES}
          placeholder={
            'One point per line works best, for example:\n- Logo is too small on phones\n- Add a WhatsApp chat button'
          }
          aria-invalid={Boolean(notesError)}
          aria-describedby={notesError ? notesErrorId : notesHint}
        />
        {speech.listening ? (
          <p className="text-sm text-muted-foreground italic" aria-live="polite">
            {speech.interim || 'Listening…'}
          </p>
        ) : null}
        {speech.error ? <p className="text-sm text-destructive">{speech.error}</p> : null}
        {notesError ? (
          <p id={notesErrorId} className="text-sm font-medium text-destructive">
            {notesError}
          </p>
        ) : (
          <p
            id={notesHint}
            className="flex items-start justify-between gap-4 text-sm text-muted-foreground"
          >
            <span className="min-w-0">
              Don’t include passwords. Card, account and IFSC numbers are removed automatically.
            </span>
            <span aria-hidden="true" className="shrink-0 tabular-nums">
              {notes.length.toLocaleString('en-IN')}/{MAX_FEEDBACK_NOTES.toLocaleString('en-IN')}
            </span>
          </p>
        )}
        {speech.supported ? (
          <p className="text-xs text-muted-foreground">
            Voice is turned into text by your browser (in Chrome, by Google’s speech service).
          </p>
        ) : null}
      </div>

      <div className="grid gap-2">
        <span className="text-sm font-medium" id={`${formId}-shots`}>
          Screenshots{' '}
          <span className="text-xs font-normal text-muted-foreground">
            Optional · up to {MAX_UPLOADS_PER_FEEDBACK}, {MAX_MB} MB each
          </span>
        </span>
        <div
          onDragOver={(event) => {
            event.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={cn(
            'flex flex-col items-center gap-2 rounded-lg border border-dashed p-4 text-center transition-colors',
            dragging && 'border-primary bg-accent',
          )}
        >
          <ImagePlus className="size-6 text-muted-foreground" aria-hidden="true" />
          <p className="text-sm text-muted-foreground">
            Drop images here, paste them, or{' '}
            <button
              type="button"
              className="font-medium text-primary underline-offset-4 hover:underline focus-visible:underline"
              onClick={() => fileInput.current?.click()}
              aria-describedby={`${formId}-shots`}
            >
              choose files
            </button>
          </p>
          <input
            ref={fileInput}
            type="file"
            accept={ACCEPT}
            multiple
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={(event) => {
              addFiles([...(event.target.files ?? [])]);
              event.target.value = '';
            }}
          />
        </div>
        {fileError ? (
          <p className="text-sm font-medium text-destructive" role="alert">
            {fileError}
          </p>
        ) : null}
        {attachments.length ? (
          <ul className="grid grid-cols-3 gap-2 sm:grid-cols-6" aria-label="Attached screenshots">
            {attachments.map((item) => (
              <li
                key={item.id}
                className="group relative overflow-hidden rounded-md border bg-muted"
              >
                <img
                  src={item.preview}
                  alt={item.file.name}
                  className="aspect-square w-full object-cover"
                />
                <Button
                  type="button"
                  size="icon"
                  variant="secondary"
                  className="absolute top-1 right-1 size-7"
                  aria-label={`Remove ${item.file.name}`}
                  onClick={() => removeAttachment(item.id)}
                >
                  <X />
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="grid gap-2 sm:w-72">
          <Label htmlFor={`${formId}-meeting`}>
            Meeting <span className="text-xs font-normal text-muted-foreground">Optional</span>
          </Label>
          <NativeSelect
            id={`${formId}-meeting`}
            value={meetingId}
            onChange={(event) => setMeetingId(event.target.value)}
          >
            <option value="">No meeting</option>
            {(meetings.data ?? []).map((meeting) => (
              <option key={meeting.id} value={meeting.id}>
                {meeting.title} · {formatDateOnly(meeting.date)}
              </option>
            ))}
          </NativeSelect>
        </div>
        <Button type="submit" disabled={submit.isPending} className="sm:w-auto">
          {submit.isPending ? <Loader2 className="animate-spin" /> : <Send />}
          {submit.isPending ? 'Sending…' : 'Send feedback'}
        </Button>
      </div>
    </form>
  );
}
