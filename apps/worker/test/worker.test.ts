import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MemoryQueue } from '@teevrakarya/api/queue';
import type { SendEmailJob } from '@teevrakarya/shared';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { createFileMailer, type EmailMessage, type Mailer } from '../src/email/mailer';
import { escapeHtml, renderEmail } from '../src/email/templates';
import { parseWorkerEnv } from '../src/env';
import { registerJobs } from '../src/jobs';

const silent = pino({ level: 'silent' });

describe('email templates', () => {
  it('renders the verification email with a working link', () => {
    const email = renderEmail({
      template: 'verify_email',
      to: 'asha@example.com',
      data: { name: 'Asha', url: 'https://teevrakarya.app/verify-email?token=abc' },
    });
    expect(email.subject).toBe('Verify your email for Teevrakarya');
    expect(email.text).toContain('https://teevrakarya.app/verify-email?token=abc');
    expect(email.html).toContain('href="https://teevrakarya.app/verify-email?token=abc"');
  });

  it('renders invites with role, project and expiry in DD MMM YYYY', () => {
    const email = renderEmail({
      template: 'invite',
      to: 'client@example.ae',
      data: {
        inviterName: 'Ravi',
        projectName: 'Acme Web',
        workspaceName: 'Verma Digital',
        roleLabel: 'Client owner',
        url: 'https://teevrakarya.app/invite/tok',
        expiresAt: '2026-12-30T10:00:00.000Z',
      },
    });
    expect(email.subject).toBe('Ravi invited you to Acme Web on Teevrakarya');
    expect(email.text).toContain('as Client owner');
    expect(email.text).toContain('30 Dec 2026');
  });

  it('shows the password-changed time in the user’s own timezone', () => {
    const email = renderEmail({
      template: 'password_changed',
      to: 'a@example.com',
      data: { name: 'A', changedAt: '2026-12-22T18:30:00.000Z', timeZone: 'Asia/Kolkata' },
    });
    expect(email.text).toContain('23 Dec 2026, 00:00 IST');
  });

  it('escapes names so they cannot inject HTML', () => {
    const email = renderEmail({
      template: 'verify_email',
      to: 'a@example.com',
      data: { name: '<script>alert(1)</script>', url: 'https://teevrakarya.app/x' },
    });
    expect(email.html).not.toContain('<script>');
    expect(email.html).toContain('&lt;script&gt;');
    expect(escapeHtml(`"'&`)).toBe('&quot;&#39;&amp;');
  });

  it('refuses non-http links', () => {
    expect(() =>
      renderEmail({
        template: 'reset_password',
        to: 'a@example.com',
        data: { name: 'A', url: 'javascript:alert(1)' },
      }),
    ).toThrow(/http/);
  });
});

describe('email job', () => {
  it('renders and sends queued emails through the mailer', async () => {
    const sent: EmailMessage[] = [];
    const mailer: Mailer = {
      name: 'fake',
      send: (message) => Promise.resolve(void sent.push(message)),
    };
    const queue = new MemoryQueue();
    registerJobs(queue, { mailer, logger: silent });
    await queue.start();

    const job: SendEmailJob = {
      template: 'reset_password',
      to: 'asha@example.com',
      data: { name: 'Asha', url: 'http://localhost:5173/reset-password?token=t' },
    };
    await queue.enqueue('email.send', job);
    await queue.drain();

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      to: 'asha@example.com',
      subject: 'Reset your Teevrakarya password',
    });
  });

  it('rejects invalid job payloads before they reach a handler', async () => {
    const queue = new MemoryQueue();
    await expect(
      queue.enqueue('email.send', {
        template: 'verify_email',
        to: 'nope',
        data: { name: 'A', url: 'x' },
      }),
    ).rejects.toThrow();
  });

  it('the file mailer writes emails as JSON for e2e tests', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'tk-outbox-'));
    await createFileMailer(dir).send({
      to: 'a@example.com',
      subject: 'Hi',
      text: 'Hello',
      html: '<p>Hello</p>',
    });
    const [file] = await readdir(dir);
    const saved = JSON.parse(await readFile(path.join(dir, file ?? ''), 'utf8')) as EmailMessage;
    expect(saved).toMatchObject({ to: 'a@example.com', subject: 'Hi' });
  });
});

describe('worker settings', () => {
  const base = { MONGODB_URI: 'mongodb://127.0.0.1:27018/tk' };

  it('needs credentials for SMTP and Resend', () => {
    expect(() => parseWorkerEnv({ ...base, EMAIL_PROVIDER: 'smtp' })).toThrow(/SMTP_HOST/);
    expect(() => parseWorkerEnv({ ...base, EMAIL_PROVIDER: 'resend' })).toThrow(/RESEND_API_KEY/);
  });

  it('never prints emails (with their secret links) in production', () => {
    expect(() =>
      parseWorkerEnv({ ...base, NODE_ENV: 'production', EMAIL_PROVIDER: 'console' }),
    ).toThrow(/production/);
    expect(() =>
      parseWorkerEnv({ ...base, NODE_ENV: 'production', EMAIL_PROVIDER: 'file' }),
    ).toThrow(/production/);
  });

  it('defaults to the agenda queue and console email', () => {
    expect(parseWorkerEnv(base)).toMatchObject({
      QUEUE_DRIVER: 'agenda',
      EMAIL_PROVIDER: 'console',
      SMTP_PORT: 465,
    });
  });
});
