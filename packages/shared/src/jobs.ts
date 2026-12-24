import { z } from 'zod';

/**
 * Background jobs. The API enqueues them, the worker runs them.
 * Payloads are validated on both sides, so a bad job never reaches a handler.
 */

const recipient = z.email();

export const sendEmailJobSchema = z.discriminatedUnion('template', [
  z.object({
    template: z.literal('verify_email'),
    to: recipient,
    data: z.object({ name: z.string(), url: z.url() }),
  }),
  z.object({
    template: z.literal('reset_password'),
    to: recipient,
    data: z.object({ name: z.string(), url: z.url() }),
  }),
  z.object({
    template: z.literal('invite'),
    to: recipient,
    data: z.object({
      inviterName: z.string(),
      projectName: z.string(),
      workspaceName: z.string(),
      roleLabel: z.string(),
      url: z.url(),
      expiresAt: z.iso.datetime(),
    }),
  }),
  z.object({
    template: z.literal('password_changed'),
    to: recipient,
    data: z.object({ name: z.string(), changedAt: z.iso.datetime(), timeZone: z.string() }),
  }),
  z.object({
    template: z.literal('notification'),
    to: recipient,
    data: z.object({
      name: z.string(),
      title: z.string(),
      body: z.string(),
      projectName: z.string(),
      url: z.url(),
    }),
  }),
]);

export type SendEmailJob = z.infer<typeof sendEmailJobSchema>;
export type EmailTemplate = SendEmailJob['template'];

/** Read the screenshots of one feedback batch and split it into draft requests. */
export const processFeedbackJobSchema = z.object({
  feedbackId: z.string().regex(/^[a-f\d]{24}$/i),
});

const objectId = z.string().regex(/^[a-f\d]{24}$/i);

/** Process one stored GitHub webhook delivery. */
export const githubWebhookJobSchema = z.object({ deliveryId: z.string().regex(/^[\w-]{1,100}$/) });

/** First connect: import recent commits and pull requests. */
export const githubImportJobSchema = z.object({ repositoryId: objectId });

/** After downtime: fetch what was missed since the last seen commit. */
export const githubCatchUpJobSchema = z.object({ repositoryId: objectId });

/** Compute (or refresh) a request's embedding. */
export const embedRequestJobSchema = z.object({ requestId: objectId });

/** Suggest requests for commits that mention none (embeddings), for a person to confirm. */
export const matchCommitsJobSchema = z.object({
  repositoryId: objectId,
  shas: z
    .array(z.string().regex(/^[0-9a-f]{40}$/))
    .min(1)
    .max(100),
});

/** Answer a question or write a daily report. */
export const answerJobSchema = z.object({ answerId: objectId });

/** Embed requests that have no embedding for the current model yet. */
export const backfillJobSchema = z.object({ projectId: objectId.optional() });

/** Read a comment's screenshots and hold back anything that looks like an invoice or bank document. */
export const checkAttachmentsJobSchema = z.object({ commentId: objectId });

/** Polish a release note draft's wording with AI (the facts stay the same). */
export const releaseNotesJobSchema = z.object({ releaseNoteId: objectId });

export const JOB_SCHEMAS = {
  'email.send': sendEmailJobSchema,
  'feedback.process': processFeedbackJobSchema,
  'github.webhook': githubWebhookJobSchema,
  'github.import': githubImportJobSchema,
  'github.catch_up': githubCatchUpJobSchema,
  'ai.embed_request': embedRequestJobSchema,
  'ai.match_commits': matchCommitsJobSchema,
  'ai.answer': answerJobSchema,
  'ai.backfill': backfillJobSchema,
  'comment.check_attachments': checkAttachmentsJobSchema,
  'ai.release_notes': releaseNotesJobSchema,
} as const;

export type JobName = keyof typeof JOB_SCHEMAS;
export type JobPayload<N extends JobName> = z.infer<(typeof JOB_SCHEMAS)[N]>;

export const JOB_NAMES = Object.keys(JOB_SCHEMAS) as JobName[];

export function parseJobPayload<N extends JobName>(name: N, payload: unknown): JobPayload<N> {
  // TypeScript cannot link JOB_SCHEMAS[name] to N, so the result is cast; the schema did the checking.
  const schema: z.ZodType = JOB_SCHEMAS[name];
  return schema.parse(payload) as JobPayload<N>;
}
