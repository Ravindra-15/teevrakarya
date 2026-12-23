import { createHmac } from 'node:crypto';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { agencyWithProject } from './helpers';

const SECRET = process.env.E2E_GITHUB_WEBHOOK_SECRET ?? 'e2e-github-webhook-secret-0123456789';
const sha = (n: number) => n.toString(16).padStart(40, '0');

async function signedPush(request: APIRequestContext, message: string) {
  const body = JSON.stringify({
    ref: 'refs/heads/main',
    before: sha(1),
    after: sha(3),
    repository: { id: 9003, full_name: 'verma-digital/shopkart-admin', default_branch: 'main' },
    installation: { id: 101 },
    commits: [
      {
        id: sha(3),
        message,
        timestamp: '2026-12-23T11:00:00Z',
        author: { name: 'Neha Gupta', username: 'neha-dev' },
        added: ['src/checkout/coupon.ts'],
      },
    ],
  });
  const response = await request.post('/api/v1/webhooks/github', {
    data: body,
    headers: {
      'content-type': 'application/json',
      'x-github-event': 'push',
      'x-github-delivery': `assistant-${Date.now()}`,
      'x-hub-signature-256': `sha256=${createHmac('sha256', SECRET).update(body).digest('hex')}`,
    },
  });
  expect(response.status()).toBe(202);
}

test('the assistant answers from the board, writes reports, and AI suggests links', async ({
  browser,
}) => {
  const { owner, projectId } = await agencyWithProject(browser, 'Assistant Shop');
  const api = owner.context.request;
  const headers = { Authorization: `Bearer ${owner.accessToken}` };
  for (const title of ['Coupon total is wrong at checkout', 'Add a WhatsApp chat button']) {
    const created = await api.post(`/api/v1/projects/${projectId}/requests`, {
      data: { title, type: 'feature' },
      headers,
    });
    expect(created.status()).toBe(201);
    const { request } = (await created.json()) as { request: { key: string; version: number } };
    const moved = await api.post(`/api/v1/projects/${projectId}/requests/${request.key}/move`, {
      data: { version: request.version, status: 'approved' },
      headers,
    });
    expect(moved.status()).toBe(200);
  }
  const page = owner.page;

  await test.step('asking a question shows the matching requests (AI is off here)', async () => {
    await page.goto(`/app/projects/${projectId}/assistant`);
    await page.getByLabel('Your question').fill('How is the coupon checkout problem going?');
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    const answer = page
      .getByRole('listitem')
      .filter({ hasText: 'How is the coupon checkout problem going?' });
    await expect(answer.getByText(/AI is not turned on/)).toBeVisible({ timeout: 15_000 });
    await expect(
      answer.getByRole('link', { name: /TK-1 Coupon total is wrong at checkout/ }),
    ).toBeVisible();
  });

  await test.step('a daily report is ready to copy or share on WhatsApp', async () => {
    await page.getByRole('button', { name: 'Today’s priorities' }).click();
    const card = page
      .getByRole('listitem')
      .filter({ hasText: 'Assistant Shop · Today’s priorities' });
    await expect(card).toBeVisible({ timeout: 15_000 });
    await expect(card.getByRole('button', { name: 'Copy' })).toBeVisible();
    await expect(card.getByRole('link', { name: 'Share on WhatsApp' })).toHaveAttribute(
      'href',
      /^https:\/\/wa\.me\/\?text=/,
    );
  });

  await test.step('a commit that names no request is suggested, and confirming it moves the card', async () => {
    const start = await api.post(`/api/v1/projects/${projectId}/github/install`, { headers });
    expect(start.status()).toBe(200);
    const url = new URL(((await start.json()) as { url: string }).url);
    const linked = await api.post('/api/v1/github/callback', {
      data: {
        code: url.searchParams.get('code'),
        installationId: Number(url.searchParams.get('installation_id')),
        state: url.searchParams.get('state'),
      },
      headers,
    });
    expect(linked.status()).toBe(200);
    const connected = await api.post(`/api/v1/projects/${projectId}/repositories`, {
      data: { installationId: 101, githubRepoId: 9003, label: 'Admin panel' },
      headers,
    });
    expect(connected.status()).toBe(201);
    await signedPush(api, 'Coupon total fix in the checkout');

    await page.goto(`/app/projects/${projectId}/code`);
    const suggestions = page.getByRole('region', { name: /Suggested links/ });
    await expect(suggestions.getByText('Coupon total fix in the checkout')).toBeVisible({
      timeout: 15_000,
    });
    await expect(suggestions.getByText(/% match/)).toBeVisible();
    await suggestions.getByRole('button', { name: 'Confirm' }).click();
    await expect(page.getByText(/linked to TK-1/)).toBeVisible();

    await page.goto(`/app/projects/${projectId}/board`);
    await expect(
      page
        .getByRole('region', { name: 'In progress' })
        .getByText('Coupon total is wrong at checkout'),
    ).toBeVisible();
  });
});
