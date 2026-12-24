import { mkdtemp, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { MemoryQueue } from '@teevrakarya/api/queue';
import { detectFinancialDocument, type SendEmailJob } from '@teevrakarya/shared';
import { pino } from 'pino';
import { describe, expect, it } from 'vitest';
import { createFileMailer, type EmailMessage, type Mailer } from '../src/email/mailer';
import { escapeHtml, renderEmail } from '../src/email/templates';
import { parseWorkerEnv } from '../src/env';
import { embedderFromEnv, gatewayFromEnv } from '../src/code';
import { createTransformersEmbedder } from '../src/embedder';
import { registerJobs } from '../src/jobs';
import { createTesseractReader } from '../src/ocr';

const silent = pino({ level: 'silent' });
const noCode = {
  processDelivery: () => Promise.resolve(),
  importRepository: () => Promise.resolve(),
  catchUpRepository: () => Promise.resolve(),
};
const noAssistant = {
  embedRequest: () => Promise.resolve(),
  backfill: () => Promise.resolve(0),
  matchCommits: () => Promise.resolve(0),
  answer: () => Promise.resolve(),
};
const noPortal = {
  checkAttachments: () => Promise.resolve(0),
  polishReleaseNote: () => Promise.resolve(),
};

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
    registerJobs(queue, {
      mailer,
      logger: silent,
      processFeedback: () => Promise.resolve(),
      code: noCode,
      assistant: noAssistant,
      portal: noPortal,
    });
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

  it('keeps AI off and stores files in the database unless configured', () => {
    const env = parseWorkerEnv(base);
    expect(env.AI_PROVIDER).toBe('none');
    expect(env.FILE_STORAGE).toBe('database');
    expect(env.OCR_ENABLED).toBe(true);
  });

  it('needs a key for the hosted AI providers and a URL for Cloudinary', () => {
    expect(() => parseWorkerEnv({ ...base, AI_PROVIDER: 'groq' })).toThrow(/GROQ_API_KEY/);
    expect(() => parseWorkerEnv({ ...base, AI_PROVIDER: 'gemini' })).toThrow(/GEMINI_API_KEY/);
    expect(() => parseWorkerEnv({ ...base, FILE_STORAGE: 'cloudinary' })).toThrow(/CLOUDINARY_URL/);
    expect(() =>
      parseWorkerEnv({ ...base, FILE_STORAGE: 'cloudinary', CLOUDINARY_URL: 'https://x' }),
    ).toThrow(/cloudinary:\/\//);
    expect(
      parseWorkerEnv({ ...base, AI_PROVIDER: 'groq', GROQ_API_KEY: 'gsk_test' }).AI_PROVIDER,
    ).toBe('groq');
  });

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

describe('feedback job', () => {
  it('passes the feedback id and attempt details to the intake processor', async () => {
    const calls: unknown[] = [];
    const queue = new MemoryQueue();
    registerJobs(queue, {
      mailer: { name: 'fake', send: () => Promise.resolve() },
      logger: silent,
      processFeedback: (feedbackId, meta) => Promise.resolve(void calls.push({ feedbackId, meta })),
      code: noCode,
      assistant: noAssistant,
      portal: noPortal,
    });
    await queue.start();
    await queue.enqueue('feedback.process', { feedbackId: '64b7f0c2a1b2c3d4e5f60718' });
    await queue.drain();
    expect(calls).toEqual([
      { feedbackId: '64b7f0c2a1b2c3d4e5f60718', meta: { attempt: 1, maxAttempts: 1, jobId: '1' } },
    ]);
  });

  it('rejects a feedback job without a valid id', async () => {
    await expect(
      new MemoryQueue().enqueue('feedback.process', { feedbackId: 'x' }),
    ).rejects.toThrow();
  });
});

describe('screenshot OCR (Tesseract.js with the bundled English data, no network)', () => {
  const fixture = (name: string) => readFile(path.join(import.meta.dirname, 'fixtures', name));

  it('reads text from a screenshot and spots an invoice', async () => {
    const reader = createTesseractReader(silent);
    try {
      const text = await reader.read(await fixture('screenshot-text.png'));
      expect(text).toMatch(/Checkout page/i);
      expect(text).toMatch(/broken on mobile/i);
      expect(detectFinancialDocument(text).flagged).toBe(false);

      const invoice = await reader.read(await fixture('invoice.png'));
      const check = detectFinancialDocument(invoice);
      expect(check.flagged).toBe(true);
      expect(check.reasons).toEqual(expect.arrayContaining(['invoice', 'bank_details']));
    } finally {
      await reader.close();
    }
  }, 60_000);
});

describe('GitHub jobs', () => {
  it('routes deliveries, imports and catch-ups to the code processor', async () => {
    const calls: string[] = [];
    const queue = new MemoryQueue();
    registerJobs(queue, {
      mailer: { name: 'fake', send: () => Promise.resolve() },
      logger: silent,
      processFeedback: () => Promise.resolve(),
      code: {
        processDelivery: (id) => Promise.resolve(void calls.push(`delivery ${id}`)),
        importRepository: (id) => Promise.resolve(void calls.push(`import ${id}`)),
        catchUpRepository: (id) => Promise.resolve(void calls.push(`catch-up ${id}`)),
      },
      assistant: noAssistant,
      portal: noPortal,
    });
    await queue.start();
    const repositoryId = '64b7f0c2a1b2c3d4e5f60718';
    await queue.enqueue('github.webhook', { deliveryId: 'abc-123' });
    await queue.enqueue('github.import', { repositoryId });
    await queue.enqueue('github.catch_up', { repositoryId });
    await queue.drain();
    expect(calls).toEqual([
      'delivery abc-123',
      `import ${repositoryId}`,
      `catch-up ${repositoryId}`,
    ]);
  });

  it('turns GitHub off unless every app setting is present', () => {
    const base = { MONGODB_URI: 'mongodb://127.0.0.1:27018/tk' };
    expect(gatewayFromEnv(parseWorkerEnv(base))).toBeNull();
    expect(() => parseWorkerEnv({ ...base, GITHUB_APP_ID: '1' })).toThrow(/GitHub needs all/);
  });
});

describe('portal jobs', () => {
  it('routes comment screenshot checks and release notes polishing', async () => {
    const calls: string[] = [];
    const queue = new MemoryQueue();
    registerJobs(queue, {
      mailer: { name: 'fake', send: () => Promise.resolve() },
      logger: silent,
      processFeedback: () => Promise.resolve(),
      code: noCode,
      assistant: noAssistant,
      portal: {
        checkAttachments: (id) => Promise.resolve(void calls.push(`check ${id}`)).then(() => 0),
        polishReleaseNote: (id, meta) =>
          Promise.resolve(void calls.push(`polish ${id} ${meta.maxAttempts}`)),
      },
    });
    await queue.start();
    const id = '64b7f0c2a1b2c3d4e5f60718';
    await queue.enqueue('comment.check_attachments', { commentId: id });
    await queue.enqueue('ai.release_notes', { releaseNoteId: id });
    await queue.drain();
    expect(calls).toEqual([`check ${id}`, `polish ${id} 1`]);
  });
});

describe('assistant jobs', () => {
  it('routes embeddings, backfills, matching and answers to the assistant', async () => {
    const calls: string[] = [];
    const queue = new MemoryQueue();
    registerJobs(queue, {
      mailer: { name: 'fake', send: () => Promise.resolve() },
      logger: silent,
      processFeedback: () => Promise.resolve(),
      code: noCode,
      assistant: {
        embedRequest: (id) => Promise.resolve(void calls.push(`embed ${id}`)),
        backfill: () => Promise.resolve(void calls.push('backfill')).then(() => 0),
        matchCommits: (id, shas) =>
          Promise.resolve(void calls.push(`match ${id} ${shas.length}`)).then(() => 0),
        answer: (id) => Promise.resolve(void calls.push(`answer ${id}`)),
      },
      portal: noPortal,
    });
    await queue.start();
    const id = '64b7f0c2a1b2c3d4e5f60718';
    await queue.enqueue('ai.embed_request', { requestId: id });
    await queue.enqueue('ai.backfill', {});
    await queue.enqueue('ai.match_commits', { repositoryId: id, shas: ['a'.repeat(40)] });
    await queue.enqueue('ai.answer', { answerId: id });
    await queue.drain();
    expect(calls).toEqual([`embed ${id}`, 'backfill', `match ${id} 1`, `answer ${id}`]);
  });

  it('picks the embedder from EMBEDDINGS', () => {
    const options = { cacheDir: '.data/models', logger: silent };
    expect(embedderFromEnv('off', options)).toBeNull();
    expect(embedderFromEnv('hashing', options)?.model).toMatch(/^hashing-/);
    expect(embedderFromEnv('local', options)?.model).toBe('Xenova/all-MiniLM-L6-v2@q8');
  });

  // Downloads the ~23 MB model on first run, so it runs only when asked: TK_MODEL_TESTS=1.
  it.skipIf(!process.env.TK_MODEL_TESTS)(
    'the local model puts related work close together',
    async () => {
      const embedder = createTransformersEmbedder({
        cacheDir: path.join(import.meta.dirname, '..', '..', '..', '.data', 'models'),
        logger: silent,
      });
      try {
        const [coupon, couponCommit, chat, cart, cartAgain] = await embedder.embed([
          'Coupon total is wrong at checkout',
          'Correct the coupon discount calculation in the cart',
          'Add a WhatsApp chat button',
          'Cart empties after refresh',
          'Items disappear from the cart when the page is reloaded',
        ]);
        const dot = (a: number[] = [], b: number[] = []) =>
          a.reduce((sum, value, i) => sum + value * (b[i] ?? 0), 0);
        expect(coupon).toHaveLength(384);
        expect(dot(coupon, couponCommit)).toBeGreaterThan(embedder.suggestThreshold);
        expect(dot(coupon, chat)).toBeLessThan(embedder.suggestThreshold);
        // The same request in other words is a likely duplicate; different work is not.
        expect(dot(cart, cartAgain)).toBeGreaterThan(embedder.duplicateThreshold);
        expect(dot(coupon, cart)).toBeLessThan(embedder.duplicateThreshold);
      } finally {
        await embedder.close();
      }
    },
    120_000,
  );
});
