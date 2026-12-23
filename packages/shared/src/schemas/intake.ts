import { z } from 'zod';
import { MAX_FEEDBACK_NOTES } from '../intake';
import { REQUEST_PRIORITIES, REQUEST_TYPES } from '../requests';
import { objectIdSchema } from './common';
import { doneWhenSchema, requestDescriptionSchema, requestTitleSchema } from './requests';

/** Multipart form fields arrive as strings; an empty meeting means "no meeting". */
export const submitFeedbackSchema = z.object({
  notes: z
    .string()
    .max(MAX_FEEDBACK_NOTES, {
      error: `Keep notes under ${MAX_FEEDBACK_NOTES.toLocaleString('en-IN')} characters`,
    })
    .default('')
    .transform((value) => value.replace(/\r\n?/g, '\n').trim()),
  meetingId: z.preprocess(
    (value) => (value === '' || value === 'none' ? undefined : value),
    objectIdSchema.optional(),
  ),
});
export type SubmitFeedbackInput = z.infer<typeof submitFeedbackSchema>;

/** The author's checked version of a draft. Priority is applied only for project managers. */
export const createFromDraftSchema = z.object({
  title: requestTitleSchema,
  description: requestDescriptionSchema.optional(),
  type: z.enum(REQUEST_TYPES, { error: 'Choose a type' }),
  priority: z.enum(REQUEST_PRIORITIES).optional(),
  doneWhen: doneWhenSchema.optional(),
  meetingId: objectIdSchema.nullable().optional(),
});
export type CreateFromDraftInput = z.infer<typeof createFromDraftSchema>;
