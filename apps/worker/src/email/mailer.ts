import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import nodemailer from 'nodemailer';
import type { Logger } from 'pino';
import type { WorkerEnv } from '../env';

export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

export interface Mailer {
  readonly name: string;
  send(message: EmailMessage): Promise<void>;
}

/** Development: prints the email (with its links) in the worker terminal. */
export function createConsoleMailer(logger: Logger): Mailer {
  return {
    name: 'console',
    send(message) {
      logger.info(`\n📧 Email to ${message.to}\nSubject: ${message.subject}\n\n${message.text}\n`);
      return Promise.resolve();
    },
  };
}

/** Development and e2e tests: writes each email as a JSON file that tests can read. */
export function createFileMailer(outboxDir: string): Mailer {
  return {
    name: 'file',
    async send(message) {
      await mkdir(outboxDir, { recursive: true });
      const file = path.join(outboxDir, `${Date.now()}-${randomUUID().slice(0, 8)}.json`);
      await writeFile(
        file,
        JSON.stringify({ ...message, sentAt: new Date().toISOString() }, null, 2),
        'utf8',
      );
    },
  };
}

export function createSmtpMailer(options: {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
}): Mailer {
  const transport = nodemailer.createTransport({
    host: options.host,
    port: options.port,
    secure: options.secure,
    // Ports other than 465 (587, or 2525 on hosts that block SMTP ports) start in plain text:
    // insist on STARTTLS so a password or a sign-in link never crosses the network unencrypted.
    requireTLS: !options.secure,
    auth: { user: options.user, pass: options.pass },
  });
  return {
    name: 'smtp',
    async send(message) {
      await transport.sendMail({ from: options.from, ...message });
    },
  };
}

/** Resend's HTTP API (free tier), no SDK needed. */
export function createResendMailer(options: { apiKey: string; from: string }): Mailer {
  return {
    name: 'resend',
    async send(message) {
      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${options.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          from: options.from,
          to: [message.to],
          subject: message.subject,
          text: message.text,
          html: message.html,
        }),
      });
      if (!response.ok) throw new Error(`Resend refused the email (HTTP ${response.status})`);
    },
  };
}

export function createMailer(env: WorkerEnv, logger: Logger): Mailer {
  switch (env.EMAIL_PROVIDER) {
    case 'console':
      return createConsoleMailer(logger);
    case 'file':
      return createFileMailer(path.resolve(env.OUTBOX_DIR));
    case 'smtp':
      return createSmtpMailer({
        host: env.SMTP_HOST ?? '',
        port: env.SMTP_PORT,
        secure: env.SMTP_SECURE,
        user: env.SMTP_USER ?? '',
        pass: env.SMTP_PASS ?? '',
        from: env.EMAIL_FROM,
      });
    case 'resend':
      return createResendMailer({ apiKey: env.RESEND_API_KEY ?? '', from: env.EMAIL_FROM });
  }
}
