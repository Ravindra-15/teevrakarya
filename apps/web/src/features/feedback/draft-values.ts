import type {
  CreateFromDraftInput,
  FeedbackDraftDto,
  RequestPriority,
  RequestType,
} from '@teevrakarya/shared';
import { cleanDoneWhen } from '@/components/common/done-when';

export interface DraftValues {
  title: string;
  description: string;
  type: RequestType;
  priority: RequestPriority;
  doneWhen: string[];
}

export type DraftErrors = Partial<Record<keyof DraftValues, string>>;

export const valuesFromDraft = (draft: FeedbackDraftDto): DraftValues => ({
  title: draft.title,
  description: draft.description,
  type: draft.type,
  priority: draft.priority,
  doneWhen: [...draft.doneWhen],
});

/** The same limits as the server, shown inline before anything is sent. */
export function validateDraft(values: DraftValues): DraftErrors {
  const errors: DraftErrors = {};
  const title = values.title.trim();
  if (title.length < 3) errors.title = 'Use at least 3 characters.';
  else if (title.length > 140) errors.title = 'Keep the title under 140 characters.';
  if (values.description.trim().length > 10_000) {
    errors.description = 'Keep the description under 10,000 characters.';
  }
  return errors;
}

export function draftInput(values: DraftValues): CreateFromDraftInput {
  return {
    title: values.title.trim(),
    description: values.description.trim(),
    type: values.type,
    priority: values.priority,
    doneWhen: cleanDoneWhen(values.doneWhen),
  };
}
