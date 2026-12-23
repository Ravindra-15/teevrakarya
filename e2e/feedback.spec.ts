import path from 'node:path';
import { expect, test } from '@playwright/test';
import { agencyWithProject, inviteAndJoin } from './helpers';

const screenshot = path.resolve('apps/worker/test/fixtures/screenshot-text.png');
const invoice = path.resolve('apps/worker/test/fixtures/invoice.png');

test('client feedback becomes checked requests, and an invoice stays with the PM', async ({
  browser,
}) => {
  const { owner, projectId } = await agencyWithProject(browser, 'Feedback App');
  const client = await inviteAndJoin(browser, owner, projectId, 'client_member', 'Omar Khan');
  const feedbackUrl = `/app/projects/${projectId}/feedback`;

  await test.step('a client member sends notes with two screenshots', async () => {
    const page = client.page;
    await page.goto(feedbackUrl);
    await page
      .getByLabel('Notes')
      .fill(
        'Checkout:\n- Pay now button is broken on mobile\n- Add a WhatsApp chat button\n\nCard 4111 1111 1111 1111 was charged twice',
      );
    await page.locator('input[type="file"]').setInputFiles([screenshot, invoice]);
    await expect(
      page.getByRole('list', { name: 'Attached screenshots' }).getByRole('listitem'),
    ).toHaveCount(2);
    await page.getByRole('button', { name: 'Send feedback' }).click();
    await expect(page.getByRole('heading', { name: 'Feedback from Omar Khan' })).toBeVisible();
  });

  await test.step('drafts appear once the worker has read everything', async () => {
    const page = client.page;
    await expect(page.getByRole('heading', { name: /^Drafts/ })).toBeVisible({ timeout: 30_000 });
    const first = page.getByRole('form', { name: 'Draft 1' });
    await expect(first.getByLabel('Title')).toHaveValue(
      'Checkout: Pay now button is broken on mobile',
    );
    await expect(page.getByText(/removed one card, account or IFSC number/)).toBeVisible();
    await expect(page.getByText(/One screenshot looked like an invoice/)).toBeVisible();
    // Only the ordinary screenshot is shown to the client; the invoice is held back.
    await expect(page.getByRole('button', { name: /^View / })).toHaveCount(1);
  });

  await test.step('the client edits a draft and creates the request', async () => {
    const page = client.page;
    const first = page.getByRole('form', { name: 'Draft 1' });
    await first.getByLabel('Title').fill('Fix the Pay now button on mobile');
    await first.getByLabel('How urgent is it?').selectOption('urgent');
    await first.getByRole('button', { name: 'Add a check' }).click();
    await first.getByLabel('Check 1', { exact: true }).fill('Pay now works on a 360 px phone');
    await first.getByRole('button', { name: 'Create request' }).click();
    await expect(page.getByText('Created as TK-1')).toBeVisible();
  });

  await test.step('the client discards a draft and could restore it', async () => {
    const page = client.page;
    await page
      .getByRole('form', { name: 'Draft 3' })
      .getByRole('button', { name: 'Discard' })
      .click();
    await expect(page.getByRole('button', { name: 'Restore' })).toBeVisible();
  });

  await test.step('the PM sees the held-back invoice and the request with its suggestion', async () => {
    const page = owner.page;
    await page.goto(feedbackUrl);
    await page.getByRole('link', { name: /Omar Khan/ }).click();
    await expect(page.getByText(/Held back: looks like an invoice or bill/)).toBeVisible();
    await expect(page.getByRole('button', { name: /^View / })).toHaveCount(2);

    await page.goto(`/app/projects/${projectId}/board?request=TK-1`);
    const sheet = page.getByRole('dialog');
    await expect(
      sheet.getByRole('heading', { name: 'Fix the Pay now button on mobile' }),
    ).toBeVisible();
    await expect(sheet.getByText('Suggested: Urgent')).toBeVisible();
    await expect(sheet.getByText('Pay now works on a 360 px phone')).toBeVisible();
    await expect(sheet.getByRole('link', { name: 'Created from feedback' })).toBeVisible();
  });
});
