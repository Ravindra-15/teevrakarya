import { z } from 'zod';
import { isValidDateOnly } from '../format';
import { MAX_DONE_WHEN, MAX_DONE_WHEN_ITEM } from '../intake';
import {
  COMMENT_VISIBILITIES,
  REQUEST_KEY_PATTERN,
  REQUEST_PRIORITIES,
  REQUEST_STATUSES,
  REQUEST_TYPES,
} from '../requests';
import { objectIdSchema } from './common';

/** A calendar date with no time or timezone, e.g. "2026-12-31". */
export const dateOnlySchema = z
  .string({ error: 'Choose a date' })
  .regex(/^\d{4}-\d{2}-\d{2}$/, { error: 'Choose a valid date' })
  .refine(isValidDateOnly, { error: 'Choose a valid date' });

export const requestKeySchema = z.string().regex(REQUEST_KEY_PATTERN, { error: 'Not found' });

export const requestTitleSchema = z
  .string({ error: 'Add a short title' })
  .trim()
  .min(3, { error: 'Use at least 3 characters' })
  .max(140, { error: 'Keep the title under 140 characters' });

export const requestDescriptionSchema = z
  .string()
  .trim()
  .max(10_000, { error: 'Keep the description under 10,000 characters' });

/** "Done when" checks on a request: short lines a tester can verify. */
export const doneWhenSchema = z
  .array(
    z
      .string()
      .trim()
      .min(1, { error: 'Write a check or remove it' })
      .max(MAX_DONE_WHEN_ITEM, { error: `Keep each check under ${MAX_DONE_WHEN_ITEM} characters` }),
  )
  .max(MAX_DONE_WHEN, { error: `Up to ${MAX_DONE_WHEN} checks` });

/** Estimate on a change request: hours, an INR amount, or both. Commercial data. */
export const estimateSchema = z
  .object({
    hours: z.number().min(0).max(10_000).nullable(),
    amountInr: z.number().min(0).max(1_000_000_000).nullable(),
  })
  .refine((value) => value.hours !== null || value.amountInr !== null, {
    error: 'Add hours, an amount, or both',
  });

const versionSchema = z.number({ error: 'Refresh and try again' }).int().min(0);

export const createRequestSchema = z.object({
  title: requestTitleSchema,
  description: requestDescriptionSchema.optional(),
  type: z.enum(REQUEST_TYPES, { error: 'Choose a type' }),
  doneWhen: doneWhenSchema.optional(),
  priority: z.enum(REQUEST_PRIORITIES).optional(),
  /** Team-only task (not visible to clients). Developers can only create these. */
  internal: z.boolean().optional(),
  assigneeIds: z.array(objectIdSchema).max(10, { error: 'Up to 10 people' }).optional(),
  dueDate: dateOnlySchema.nullable().optional(),
  meetingId: objectIdSchema.nullable().optional(),
  isPaidChange: z.boolean().optional(),
  estimate: estimateSchema.nullable().optional(),
});
export type CreateRequestInput = z.infer<typeof createRequestSchema>;

export const updateRequestSchema = z
  .object({
    version: versionSchema,
    title: requestTitleSchema.optional(),
    description: requestDescriptionSchema.optional(),
    type: z.enum(REQUEST_TYPES).optional(),
    doneWhen: doneWhenSchema.optional(),
    priority: z.enum(REQUEST_PRIORITIES).optional(),
    assigneeIds: z.array(objectIdSchema).max(10, { error: 'Up to 10 people' }).optional(),
    dueDate: dateOnlySchema.nullable().optional(),
    meetingId: objectIdSchema.nullable().optional(),
    isPaidChange: z.boolean().optional(),
    estimate: estimateSchema.nullable().optional(),
  })
  .refine(
    (data) => Object.entries(data).some(([key, value]) => key !== 'version' && value !== undefined),
    {
      error: 'Nothing to update',
    },
  );
export type UpdateRequestInput = z.infer<typeof updateRequestSchema>;

export const moveRequestSchema = z.object({
  version: versionSchema,
  status: z.enum(REQUEST_STATUSES),
  /** Position inside the column; lower comes first. */
  rank: z.number().finite().optional(),
  /** Required when the client owner reopens work. */
  comment: z.string().trim().max(5_000).optional(),
});
export type MoveRequestInput = z.infer<typeof moveRequestSchema>;

export const versionOnlySchema = z.object({ version: versionSchema });
export type VersionOnlyInput = z.infer<typeof versionOnlySchema>;

export const archiveRequestSchema = z.object({ version: versionSchema, archived: z.boolean() });
export type ArchiveRequestInput = z.infer<typeof archiveRequestSchema>;

export const requestListQuerySchema = z.object({
  archived: z.enum(['true', 'false']).optional(),
});

export const commentBodySchema = z
  .string({ error: 'Write a comment' })
  .trim()
  .min(1, { error: 'Write a comment' })
  .max(5_000, { error: 'Keep comments under 5,000 characters' });

export const createCommentSchema = z.object({
  body: commentBodySchema,
  visibility: z.enum(COMMENT_VISIBILITIES),
  /** A reply to this top-level comment (one level of replies). */
  parentId: objectIdSchema.optional(),
  /** People mentioned with @name. The server keeps only those who may read the comment. */
  mentions: z
    .array(objectIdSchema)
    .max(10, { error: 'Mention up to 10 people' })
    .transform((ids) => [...new Set(ids.map((id) => id.toLowerCase()))])
    .optional(),
});
export type CreateCommentInput = z.infer<typeof createCommentSchema>;

export const updateCommentSchema = z.object({ body: commentBodySchema });
export type UpdateCommentInput = z.infer<typeof updateCommentSchema>;

export const meetingSchema = z.object({
  title: z
    .string({ error: 'Name the meeting' })
    .trim()
    .min(2, { error: 'Use at least 2 characters' })
    .max(100, { error: 'Keep it under 100 characters' }),
  date: dateOnlySchema,
});
export type MeetingInput = z.infer<typeof meetingSchema>;

export const historyQuerySchema = z.object({
  before: z.iso.datetime().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
