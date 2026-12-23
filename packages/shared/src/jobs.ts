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

export const JOB_SCHEMAS = {
  'email.send': sendEmailJobSchema,
} as const;

export type JobName = keyof typeof JOB_SCHEMAS;
export type JobPayload<N extends JobName> = z.infer<(typeof JOB_SCHEMAS)[N]>;

export const JOB_NAMES = Object.keys(JOB_SCHEMAS) as JobName[];

export function parseJobPayload<N extends JobName>(name: N, payload: unknown): JobPayload<N> {
  return JOB_SCHEMAS[name].parse(payload);
}
