import { APP_NAME, formatDate, formatDateTime, type SendEmailJob } from '@teevrakarya/shared';

export interface RenderedEmail {
  subject: string;
  text: string;
  html: string;
}

/** Every value that goes into HTML is escaped. User-supplied names cannot inject markup. */
export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeLink(url: string): string {
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
    throw new Error('Email links must be http(s)');
  return parsed.toString();
}

interface Layout {
  preheader: string;
  heading: string;
  paragraphs: string[];
  action?: { label: string; url: string };
  footnote: string;
}

function layout({ preheader, heading, paragraphs, action, footnote }: Layout): string {
  const body = paragraphs
    .map(
      (p) =>
        `<p style="margin:0 0 16px;font-size:15px;line-height:24px;color:#334155">${escapeHtml(p)}</p>`,
    )
    .join('');
  const button = action
    ? `<p style="margin:24px 0"><a href="${escapeHtml(safeLink(action.url))}" style="display:inline-block;background:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 20px;border-radius:8px">${escapeHtml(action.label)}</a></p>
       <p style="margin:0 0 16px;font-size:13px;line-height:20px;color:#64748b">Or paste this link into your browser:<br><span style="word-break:break-all">${escapeHtml(safeLink(action.url))}</span></p>`
    : '';
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(heading)}</title></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif">
<span style="display:none;max-height:0;overflow:hidden">${escapeHtml(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:32px 16px">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;padding:32px">
<tr><td>
<p style="margin:0 0 24px;font-size:18px;font-weight:700;color:#4f46e5">${APP_NAME}</p>
<h1 style="margin:0 0 16px;font-size:22px;line-height:30px;color:#0f172a">${escapeHtml(heading)}</h1>
${body}${button}
<p style="margin:24px 0 0;font-size:12px;line-height:18px;color:#94a3b8">${escapeHtml(footnote)}</p>
</td></tr></table>
<p style="margin:16px 0 0;font-size:12px;color:#94a3b8">${APP_NAME} · Made in India</p>
</td></tr></table></body></html>`;
}

function textVersion({ heading, paragraphs, action, footnote }: Layout): string {
  return [
    heading,
    '',
    ...paragraphs,
    ...(action ? ['', `${action.label}: ${safeLink(action.url)}`] : []),
    '',
    footnote,
    '',
    `— ${APP_NAME}`,
  ].join('\n');
}

function build(subject: string, content: Layout): RenderedEmail {
  return { subject, text: textVersion(content), html: layout(content) };
}

export function renderEmail(job: SendEmailJob): RenderedEmail {
  switch (job.template) {
    case 'verify_email':
      return build(`Verify your email for ${APP_NAME}`, {
        preheader: 'Confirm your email to finish setting up your account.',
        heading: `Welcome, ${job.data.name}`,
        paragraphs: ['Please confirm your email address to finish setting up your account.'],
        action: { label: 'Verify email', url: job.data.url },
        footnote:
          'This link expires in 24 hours. If you did not sign up, you can ignore this email.',
      });

    case 'reset_password':
      return build(`Reset your ${APP_NAME} password`, {
        preheader: 'Use this link to choose a new password.',
        heading: 'Reset your password',
        paragraphs: [`Hi ${job.data.name}, someone asked to reset the password for your account.`],
        action: { label: 'Choose a new password', url: job.data.url },
        footnote:
          'This link expires in 1 hour and works once. If you did not ask for this, ignore this email; your password stays the same.',
      });

    case 'invite':
      return build(
        `${job.data.inviterName} invited you to ${job.data.projectName} on ${APP_NAME}`,
        {
          preheader: `Join ${job.data.projectName} as ${job.data.roleLabel}.`,
          heading: `Join ${job.data.projectName}`,
          paragraphs: [
            `${job.data.inviterName} from ${job.data.workspaceName} invited you to the project "${job.data.projectName}" as ${job.data.roleLabel}.`,
            `${APP_NAME} is where feedback becomes tracked work, and where you can see what is done.`,
          ],
          action: { label: 'Accept invite', url: job.data.url },
          footnote: `This invite works once, only for this email address, and expires on ${formatDate(job.data.expiresAt)}.`,
        },
      );

    case 'password_changed':
      return build(`Your ${APP_NAME} password was changed`, {
        preheader: 'Your password was changed.',
        heading: 'Your password was changed',
        paragraphs: [
          `Hi ${job.data.name}, the password for your account was changed on ${formatDateTime(job.data.changedAt, job.data.timeZone)}.`,
          'If this was you, you do not need to do anything.',
        ],
        footnote:
          'If this was not you, use "Forgot password" on the sign-in page right away to secure your account.',
      });

    case 'notification':
      return build(`[${job.data.projectName}] ${job.data.title}`, {
        preheader: job.data.body,
        heading: job.data.title,
        paragraphs: [`Hi ${job.data.name},`, job.data.body],
        action: { label: 'Open in Teevrakarya', url: job.data.url },
        footnote:
          'You get these emails for work you are part of. Turn them off any time in Account → Notifications.',
      });
  }
}
