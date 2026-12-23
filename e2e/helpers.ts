import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import type { Browser, BrowserContext, Page } from '@playwright/test';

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

/** The secret token at the end of an emailed link. */
export function tokenFrom(email: OutboxEmail): string {
  const url = new URL(linkFrom(email));
  return url.searchParams.get('token') ?? url.pathname.split('/').at(-1) ?? '';
}

export interface Person {
  context: BrowserContext;
  page: Page;
  accessToken: string;
  email: string;
  name: string;
}

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

/**
 * Fast setup through the API (the UI flows are tested in onboarding.spec.ts): a verified agency
 * owner with one project. Each person gets their own browser context, so cookies never mix.
 */
export async function agencyWithProject(browser: Browser, projectName: string) {
  const context = await browser.newContext();
  const email = uniqueEmail('owner');
  const registered = await context.request.post('/api/v1/auth/register', {
    data: {
      name: 'Asha Verma',
      email,
      agencyName: 'Verma Digital',
      phone: '9876543210',
      password: PASSWORD,
      consent: true,
    },
  });
  if (!registered.ok()) throw new Error(`Sign-up failed: ${registered.status()}`);
  const { accessToken } = (await registered.json()) as { accessToken: string };
  const verifyToken = tokenFrom(await waitForEmail(email, 'Verify your email'));
  await context.request.post('/api/v1/auth/verify-email', { data: { token: verifyToken } });
  const workspaces = (await (
    await context.request.get('/api/v1/workspaces', { headers: auth(accessToken) })
  ).json()) as {
    workspaces: { id: string }[];
  };
  const created = await context.request.post(
    `/api/v1/workspaces/${workspaces.workspaces[0]?.id}/projects`,
    {
      data: { name: projectName },
      headers: auth(accessToken),
    },
  );
  const { project } = (await created.json()) as { project: { id: string } };
  const owner: Person = {
    context,
    page: await context.newPage(),
    accessToken,
    email,
    name: 'Asha Verma',
  };
  return { owner, projectId: project.id };
}

/** Invites someone and signs them up from the emailed link, in a fresh browser context. */
export async function inviteAndJoin(
  browser: Browser,
  inviter: Person,
  projectId: string,
  role: string,
  name: string,
): Promise<Person> {
  const email = uniqueEmail(role);
  const invited = await inviter.context.request.post(`/api/v1/projects/${projectId}/invites`, {
    data: { email, role },
    headers: auth(inviter.accessToken),
  });
  if (!invited.ok()) throw new Error(`Invite failed: ${invited.status()}`);
  const token = tokenFrom(await waitForEmail(email, 'invited you'));
  const context = await browser.newContext();
  const joined = await context.request.post(`/api/v1/invites/${token}/register`, {
    data: { name, password: PASSWORD, timezone: 'Asia/Kolkata', consent: true },
  });
  if (!joined.ok()) throw new Error(`Joining failed: ${joined.status()}`);
  const { accessToken } = (await joined.json()) as { accessToken: string };
  return { context, page: await context.newPage(), accessToken, email, name };
}
