import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';

const OUTBOX = path.resolve('.data', 'e2e-outbox');

export interface OutboxEmail {
  to: string;
  subject: string;
  text: string;
  html: string;
  sentAt: string;
}

export function uniqueEmail(prefix: string): string {
  return `${prefix}.${Date.now()}.${Math.random().toString(36).slice(2, 7)}@example.com`;
}

/** Waits for the worker to "send" an email (the e2e mailer writes JSON files). */
export async function waitForEmail(
  to: string,
  subjectIncludes: string,
  timeoutMs = 20_000,
): Promise<OutboxEmail> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const files = (await readdir(OUTBOX).catch(() => [] as string[])).sort().reverse();
    for (const file of files) {
      const email = JSON.parse(await readFile(path.join(OUTBOX, file), 'utf8')) as OutboxEmail;
      if (email.to === to && email.subject.includes(subjectIncludes)) return email;
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`No email "${subjectIncludes}" reached ${to}`);
}

/** The first Teevrakarya link in an email, like a person clicking the button. */
export function linkFrom(email: OutboxEmail): string {
  const link = email.text.match(/https?:\/\/\S+\/(verify-email|reset-password|invite)\S*/)?.[0];
  if (!link) throw new Error(`No link in "${email.subject}"`);
  return link;
}

export const PASSWORD = 'Str0ngPassword!';
