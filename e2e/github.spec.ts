import { createHmac } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { agencyWithProject, inviteAndJoin } from './helpers';

// Matches the fake GitHub App the e2e server runs (apps/worker/src/e2e-server.ts).
const SECRET = process.env.E2E_GITHUB_WEBHOOK_SECRET ?? 'e2e-github-webhook-secret-0123456789';
const WEB_REPO = { id: 9001, full_name: 'verma-digital/shopkart-web', default_branch: 'main' };
const sha = (n: number) => n.toString(16).padStart(40, '0');
let delivery = 0;

/** Sends a webhook exactly as GitHub would: JSON body signed with HMAC-SHA256. */
async function github(request: APIRequestContext, event: string, payload: object) {
  const body = JSON.stringify(payload);
  const response = await request.post('/api/v1/webhooks/github', {
    data: body,
    headers: {
      'content-type': 'application/json',
      'x-github-event': event,
      'x-github-delivery': `e2e-${Date.now()}-${(delivery += 1)}`,
      'x-hub-signature-256': `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`,
    },
  });
  expect(response.status()).toBe(202);
}

const pullRequest = (action: string, merged: boolean, title: string) => ({
  action,
  pull_request: {
    number: 7,
    title,
    body: '',
    state: merged ? 'closed' : 'open',
    draft: false,
    merged,
    merged_at: merged ? '2026-12-23T12:00:00Z' : null,
    closed_at: merged ? '2026-12-23T12:00:00Z' : null,
    updated_at: '2026-12-23T12:00:00Z',
    base: { ref: 'main' },
    head: { ref: 'feature/chat-button' },
    user: { login: 'neha-dev' },
  },
  repository: WEB_REPO,
  installation: { id: 101 },
});

test('GitHub links commits and moves cards live; clients see a summary only', async ({
  browser,
}) => {
  const { owner, projectId } = await agencyWithProject(browser, 'ShopKart Web');
  const client = await inviteAndJoin(browser, owner, projectId, 'client_owner', 'Fatima Ali');
  const auth = { Authorization: `Bearer ${owner.accessToken}` };
  for (const title of ['Coupon total is wrong at checkout', 'Add a WhatsApp chat button']) {
    const created = await owner.context.request.post(`/api/v1/projects/${projectId}/requests`, {
      data: { title, type: 'feature' },
      headers: auth,
    });
    const { request } = (await created.json()) as { request: { key: string; version: number } };
    await owner.context.request.post(`/api/v1/projects/${projectId}/requests/${request.key}/move`, {
      data: { version: request.version, status: 'approved' },
      headers: auth,
    });
  }
  const page = owner.page;

  await test.step('the project manager connects GitHub and a repository', async () => {
    await page.goto(`/app/projects/${projectId}/code`);
    await page.getByRole('button', { name: 'Connect GitHub' }).click();
    // The fake GitHub sends the browser straight back to our callback, as GitHub does.
    await expect(page.getByText(/Connected to verma-digital/)).toBeVisible();
    await page.getByRole('button', { name: 'Add repository' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /verma-digital\/shopkart-web/ }).click();
    await dialog.getByLabel('Name').fill('Web app');
    await dialog.getByRole('button', { name: 'Connect repository' }).click();
    await expect(page.getByText('Web app', { exact: true }).first()).toBeVisible();
    await expect(page.getByText(/Imported 1 commit and 0 pull requests; 1 linked/)).toBeVisible();
  });

  await test.step('history on GitHub is linked without moving cards', async () => {
    await page.goto(`/app/projects/${projectId}/board`);
    const approved = page.getByRole('region', { name: 'Approved' });
    await expect(approved.getByText('1 commit')).toBeVisible();
  });

  await test.step('a push and a merged pull request move the card live', async () => {
    await github(owner.context.request, 'push', {
      ref: 'refs/heads/feature/chat-button',
      before: sha(1),
      after: sha(2),
      repository: WEB_REPO,
      installation: { id: 101 },
      commits: [
        {
          id: sha(2),
          message: 'TK-2: floating WhatsApp button',
          timestamp: '2026-12-23T10:00:00Z',
          author: { name: 'Neha Gupta', username: 'neha-dev' },
        },
      ],
    });
    const inProgress = page.getByRole('region', { name: 'In progress' });
    await expect(inProgress.getByText('Add a WhatsApp chat button')).toBeVisible();

    await github(
      owner.context.request,
      'pull_request',
      pullRequest('opened', false, 'Chat button (TK-2)'),
    );
    await expect(
      page.getByRole('region', { name: 'In review' }).getByText('Add a WhatsApp chat button'),
    ).toBeVisible();

    await github(
      owner.context.request,
      'pull_request',
      pullRequest('closed', true, 'Chat button (TK-2)'),
    );
    const done = page.getByRole('region', { name: 'Done' });
    await expect(done.getByText('Add a WhatsApp chat button')).toBeVisible();
    await expect(done.getByText('Merged')).toBeVisible();
  });

  await test.step('the team sees the code; the client sees progress only', async () => {
    await page.goto(`/app/projects/${projectId}/board?request=TK-2`);
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByText('TK-2: floating WhatsApp button')).toBeVisible();
    await expect(sheet.getByText('Chat button (TK-2)')).toBeVisible();

    await client.page.goto(`/app/projects/${projectId}/board?request=TK-2`);
    const clientSheet = client.page.getByRole('dialog');
    await expect(clientSheet.getByText('1 commit · 1 pull request linked')).toBeVisible();
    await expect(
      clientSheet.getByLabel('Progress per repository').getByText('Merged'),
    ).toBeVisible();
    await expect(clientSheet.getByText('floating WhatsApp button')).toHaveCount(0);
    await expect(client.page.getByRole('link', { name: 'Code' })).toHaveCount(0);
  });
});
