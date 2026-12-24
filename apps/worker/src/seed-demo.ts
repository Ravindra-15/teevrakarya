/**
 * Demo data for trying Teevrakarya and recording a walkthrough: one agency, one project, a person
 * for every role, two meetings, requests in every column, comments, mentions, a reopened request,
 * paid-change estimates, an internal task, published release notes and code on the 3D map.
 *
 * Everything goes through the real API (in this process), so history, numbering, notifications
 * and permission rules are genuine. Local databases only; run it with `npm run seed`.
 */
import { randomBytes } from 'node:crypto';
import type { SendEmailJob } from '@teevrakarya/shared';
import { loadDotEnv } from '@teevrakarya/api/load-dotenv';
import { CodeLink, Commit, Repository, User, WorkRequest } from '@teevrakarya/api/models';
import { MemoryQueue } from '@teevrakarya/api/queue';
import {
  connectDb,
  createApiServer,
  createLogger,
  disconnectDb,
  ensureIndexes,
  parseEnv,
} from '@teevrakarya/api/server';

/** A command-line tool: results go to stdout. */
const say = (line: string) => process.stdout.write(`${line}\n`);

export const DEMO_PASSWORD = 'DemoTeevra2026';
const PORT = 4199;
const API = `http://127.0.0.1:${PORT}/api/v1`;

const PEOPLE = {
  owner: {
    name: 'Asha Verma',
    email: 'asha@demo.test',
    label: 'Workspace owner (acts as project manager)',
  },
  tech_lead: { name: 'Ravi Kumar', email: 'ravi@demo.test', label: 'Tech lead' },
  developer: { name: 'Neha Gupta', email: 'neha@demo.test', label: 'Developer' },
  developer2: { name: 'Arjun Mehta', email: 'arjun@demo.test', label: 'Developer' },
  client_owner: { name: 'Fatima Ali', email: 'fatima@demo.test', label: 'Client owner (Dubai)' },
  client_member: { name: 'Omar Khan', email: 'omar@demo.test', label: 'Client member (Dubai)' },
} as const;
type Person = keyof typeof PEOPLE;

loadDotEnv();
if (process.env.NODE_ENV === 'production') {
  console.error('The demo seed never runs in production.');
  process.exit(1);
}
const mongoUri = process.env.MONGODB_URI ?? 'mongodb://127.0.0.1:27018/teevrakarya?replicaSet=rs0';
const host = /^mongodb(?:\+srv)?:\/\/(?:[^@/]+@)?([^/:?,]+)/.exec(mongoUri)?.[1] ?? '';
if (!['127.0.0.1', 'localhost'].includes(host) && !process.argv.includes('--allow-remote')) {
  console.error(
    `MONGODB_URI points to ${host || 'an unknown host'}. The seed writes demo accounts, so it only runs against a local database (add --allow-remote to override).`,
  );
  process.exit(1);
}

const env = parseEnv({
  ...process.env,
  NODE_ENV: 'development',
  PORT: String(PORT),
  MONGODB_URI: mongoUri,
  QUEUE_DRIVER: 'memory',
  JWT_ACCESS_SECRET: process.env.JWT_ACCESS_SECRET ?? randomBytes(48).toString('base64url'),
  RATE_LIMIT_GLOBAL: '100000',
  RATE_LIMIT_AUTH: '100000',
  RATE_LIMIT_WRITE: '100000',
  RATE_LIMIT_EMAIL: '100000',
  RATE_LIMIT_ASSISTANT: '100000',
  AI_FEEDBACK_PER_HOUR: '1000',
});
const logger = createLogger({ NODE_ENV: 'production', LOG_LEVEL: 'warn' }, 'seed');
await connectDb(env.MONGODB_URI, logger);
await ensureIndexes();

if (await User.exists({ email: PEOPLE.owner.email })) {
  say('Demo data is already there. Sign in at your web app with:');
  printPeople();
  await disconnectDb();
  process.exit(0);
}

// Emails and background jobs are collected here, never sent; the real worker picks up the rest.
const queue = new MemoryQueue();
const api = createApiServer({
  env,
  logger,
  queue,
  googleVerifier: null,
  github: null,
  relayWorkerEvents: false,
});
await api.listen(PORT, '127.0.0.1');

const tokens: Partial<Record<Person, string>> = {};
const ids: Partial<Record<Person, string>> = {};

async function call<T>(
  who: Person | null,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(who && tokens[who] ? { Authorization: `Bearer ${tokens[who]}` } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path} failed (${response.status}): ${text}`);
  return (text ? JSON.parse(text) : null) as T;
}

function tokenFromLastEmail(to: string, template: SendEmailJob['template']): string {
  const job = queue.jobs
    .filter((item) => item.name === 'email.send')
    .map((item) => item.payload as SendEmailJob)
    .filter((item) => item.to === to && item.template === template)
    .at(-1);
  if (!job || !('url' in job.data)) throw new Error(`No ${template} email for ${to}`);
  const url = new URL(job.data.url);
  return url.searchParams.get('token') ?? url.pathname.split('/').at(-1) ?? '';
}

interface Req {
  key: string;
  version: number;
}

let projectId = '';
const path = (rest: string) => `/projects/${projectId}${rest}`;

async function create(who: Person, body: Record<string, unknown>): Promise<string> {
  return (
    await call<{ request: Req }>(who, 'POST', path('/requests'), { type: 'feature', ...body })
  ).request.key;
}
async function current(key: string): Promise<Req> {
  return (await call<{ request: Req }>('owner', 'GET', path(`/requests/${key}`))).request;
}
async function move(key: string, statuses: string[], who: Person = 'owner', comment?: string) {
  for (const status of statuses) {
    await call(who, 'POST', path(`/requests/${key}/move`), {
      version: (await current(key)).version,
      status,
      ...(comment ? { comment } : {}),
    });
  }
}
async function update(key: string, changes: Record<string, unknown>) {
  await call('owner', 'PATCH', path(`/requests/${key}`), {
    version: (await current(key)).version,
    ...changes,
  });
}
async function comment(
  who: Person,
  key: string,
  body: string,
  extra: Record<string, unknown> = {},
) {
  return (
    await call<{ comment: { id: string } }>(who, 'POST', path(`/requests/${key}/comments`), {
      body,
      visibility: 'shared',
      ...extra,
    })
  ).comment.id;
}

try {
  // ---- People ----
  const owner = PEOPLE.owner;
  const registered = await call<{ accessToken: string; user: { id: string } }>(
    null,
    'POST',
    '/auth/register',
    {
      name: owner.name,
      email: owner.email,
      agencyName: 'Verma Digital',
      phone: '9876543210',
      password: DEMO_PASSWORD,
      consent: true,
    },
  );
  tokens.owner = registered.accessToken;
  ids.owner = registered.user.id;
  await call(null, 'POST', '/auth/verify-email', {
    token: tokenFromLastEmail(owner.email, 'verify_email'),
  });
  const { workspaces } = await call<{ workspaces: { id: string }[] }>(
    'owner',
    'GET',
    '/workspaces',
  );
  projectId = (
    await call<{ project: { id: string } }>(
      'owner',
      'POST',
      `/workspaces/${workspaces[0]?.id ?? ''}/projects`,
      {
        name: 'Shopkart',
        description:
          'The new Shopkart storefront: web app and API, delivered for Shopkart Trading LLC (Dubai).',
      },
    )
  ).project.id;

  const roles: [Person, string, string][] = [
    ['tech_lead', 'tech_lead', 'Asia/Kolkata'],
    ['developer', 'developer', 'Asia/Kolkata'],
    ['developer2', 'developer', 'Asia/Kolkata'],
    ['client_owner', 'client_owner', 'Asia/Dubai'],
    ['client_member', 'client_member', 'Asia/Dubai'],
  ];
  for (const [person, role, timezone] of roles) {
    const who = PEOPLE[person];
    await call('owner', 'POST', path('/invites'), { email: who.email, role });
    const joined = await call<{ accessToken: string; user: { id: string } }>(
      null,
      'POST',
      `/invites/${tokenFromLastEmail(who.email, 'invite')}/register`,
      { name: who.name, password: DEMO_PASSWORD, timezone, consent: true },
    );
    tokens[person] = joined.accessToken;
    ids[person] = joined.user.id;
  }

  // ---- Meetings and requests ----
  const demo = (
    await call<{ meeting: { id: string } }>('owner', 'POST', path('/meetings'), {
      title: '19 Dec demo',
      date: '2026-12-19',
    })
  ).meeting.id;
  const review = (
    await call<{ meeting: { id: string } }>('client_owner', 'POST', path('/meetings'), {
      title: '23 Dec review',
      date: '2026-12-23',
    })
  ).meeting.id;

  const coupon = await create('client_owner', {
    title: 'Coupon total is wrong at checkout',
    type: 'bug',
    meetingId: demo,
    description: 'With the code DIWALI10 the total does not go down until the page is refreshed.',
    doneWhen: [
      'The total updates as soon as a coupon is applied',
      'Removing the coupon restores the total',
    ],
  });
  await move(coupon, ['approved']);
  await update(coupon, { assigneeIds: [ids.developer], priority: 'urgent' });
  await move(coupon, ['in_progress', 'in_review', 'done']);
  await comment('client_owner', coupon, 'Customers keep writing to us about this one.');
  await comment(
    'tech_lead',
    coupon,
    'Root cause: the cart reducer rounds before applying the discount.',
    {
      visibility: 'team',
    },
  );
  await move(coupon, ['client_accepted'], 'client_owner', 'Works on my phone now, thank you!');

  const whatsapp = await create('client_owner', {
    title: 'Add a WhatsApp chat button',
    meetingId: demo,
  });
  await move(whatsapp, ['approved']);
  await update(whatsapp, { assigneeIds: [ids.developer] });
  await move(whatsapp, ['in_progress', 'done']);

  const logo = await create('client_member', {
    title: 'Logo is too small on phones',
    type: 'change',
    meetingId: demo,
  });
  await call('client_owner', 'POST', path(`/requests/${logo}/confirm`), {
    version: (await current(logo)).version,
  });
  await move(logo, ['approved']);
  await update(logo, { assigneeIds: [ids.developer2] });
  await move(logo, ['in_progress'], 'developer2');

  await create('client_member', {
    title: 'Show the delivery date on product pages',
    meetingId: review,
  });

  const tracking = await create('client_owner', {
    title: 'Add an order tracking page',
    meetingId: review,
    doneWhen: ['Customers see each step from packed to delivered'],
  });
  await update(tracking, {
    isPaidChange: true,
    estimate: { hours: 16, amountInr: 48000 },
    dueDate: '2026-12-31',
  });
  await move(tracking, ['approved']);
  await update(tracking, { assigneeIds: [ids.developer2] });
  await move(tracking, ['in_progress', 'in_review']);
  await comment(
    'owner',
    tracking,
    `@${PEOPLE.client_owner.name} this is a paid change: 16 hours, ₹48,000. It is in review now.`,
    {
      mentions: [ids.client_owner],
    },
  );

  const search = await create('owner', { title: 'Speed up search results', type: 'change' });
  await move(search, ['approved']);
  await update(search, { priority: 'high', assigneeIds: [ids.tech_lead] });

  const footer = await create('client_owner', {
    title: 'Fix the broken footer links',
    type: 'bug',
  });
  await move(footer, ['approved']);
  await update(footer, { assigneeIds: [ids.developer] });
  await move(footer, ['in_progress', 'done']);
  await move(
    footer,
    ['in_progress'],
    'client_owner',
    'Two links still go to a 404 page: Returns and Careers.',
  );

  const sdk = await create('tech_lead', {
    title: 'Upgrade the payment SDK',
    type: 'change',
    internal: true,
  });
  await update(sdk, { assigneeIds: [ids.tech_lead] });
  await move(sdk, ['in_progress'], 'tech_lead');

  await create('client_owner', { title: 'Add a size guide to product pages', meetingId: review });
  const hindi = await create('owner', { title: 'Add Hindi labels to the checkout' });
  await move(hindi, ['approved']);
  await update(hindi, { dueDate: '2026-12-20', assigneeIds: [ids.developer] });

  // ---- Release notes, published to everyone ----
  const today = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString().slice(0, 10);
  const { releaseNote } = await call<{ releaseNote: { id: string; version: number } }>(
    'owner',
    'POST',
    path('/release-notes'),
    {
      from: weekAgo,
      to: today,
    },
  );
  const edited = await call<{ releaseNote: { id: string; version: number } }>(
    'owner',
    'PATCH',
    path(`/release-notes/${releaseNote.id}`),
    {
      version: releaseNote.version,
      intro: 'A smoother checkout this week, and a new way to reach us.',
    },
  );
  await call('owner', 'POST', path(`/release-notes/${releaseNote.id}/publish`), {
    version: edited.releaseNote.version,
  });

  // ---- Code on the map (demo repositories; connect a real GitHub App for live tracking) ----
  const project = await WorkRequest.findOne({ projectId }).select('workspaceId');
  const repos = await Repository.insertMany(
    [
      ['shopkart-web', 'Web app', ['React', 'Vite']],
      ['shopkart-api', 'API', ['Node', 'MongoDB']],
    ].map(([name, label, techTags], index) => ({
      projectId,
      workspaceId: project?.workspaceId,
      installationId: 0,
      githubRepoId: 900_000 + index,
      fullName: `verma-digital/${String(name)}`,
      label,
      techTags,
      htmlUrl: `https://github.com/verma-digital/${String(name)}`,
      private: true,
      defaultBranch: 'main',
      doneBranch: 'main',
      connectedBy: ids.owner,
      connectedAt: new Date(),
      importStatus: 'done',
    })),
  );
  const commits: [number, string, string, string[]][] = [
    [
      0,
      coupon,
      'Fix coupon rounding in the cart reducer',
      ['src/cart/reducer.ts', 'src/cart/total.ts'],
    ],
    [
      1,
      coupon,
      'Apply coupons before tax on the server',
      ['api/cart/coupon.ts', 'api/cart/total.ts'],
    ],
    [
      0,
      whatsapp,
      'Floating WhatsApp chat button',
      ['src/layout/chat-button.tsx', 'src/layout/header.tsx'],
    ],
    [0, logo, 'Bigger logo on small screens', ['src/layout/header.tsx', 'src/styles/logo.css']],
    [0, tracking, 'Order tracking page', ['src/orders/tracking.tsx', 'src/orders/api.ts']],
    [1, tracking, 'Order status endpoint', ['api/orders/status.ts', 'api/orders/tracking.ts']],
    [0, footer, 'Fix footer links', ['src/layout/footer.tsx']],
    [
      1,
      sdk,
      'Upgrade the payment SDK to v5',
      ['api/payments/client.ts', 'api/payments/webhooks.ts'],
    ],
  ];
  for (const [index, [repoIndex, key, message, files]] of commits.entries()) {
    const repo = repos[repoIndex];
    const request = await WorkRequest.findOne({ projectId, key });
    if (!repo || !request) continue;
    const sha = randomBytes(20).toString('hex');
    const occurredAt = new Date(Date.now() - (commits.length - index) * 3_600_000);
    await Commit.create({
      projectId,
      repositoryId: repo._id,
      sha,
      message: `${key}: ${message}`,
      authorName: 'Neha Gupta',
      authorLogin: 'neha-dev',
      committedAt: occurredAt,
      url: `${repo.htmlUrl}/commit/${sha}`,
      files,
      requestNumbers: [request.number],
      branches: ['main'],
    });
    await CodeLink.create({
      projectId,
      requestId: request._id,
      repositoryId: repo._id,
      kind: 'commit',
      ref: sha,
      state: 'linked',
      source: 'commit_message',
      title: `${key}: ${message}`,
      url: `${repo.htmlUrl}/commit/${sha}`,
      author: 'neha-dev',
      occurredAt,
    });
  }

  say('Demo data is ready: one agency (Verma Digital), the Shopkart project and these people.');
  printPeople();
} finally {
  // Our own keep-alive connections would otherwise keep the server (and this script) open.
  api.server.closeAllConnections();
  await api.close();
  await disconnectDb();
}

function printPeople() {
  for (const person of Object.values(PEOPLE)) {
    say(`  ${person.label.padEnd(44)} ${person.email}`);
  }
  say(`Password for everyone: ${DEMO_PASSWORD}`);
}
