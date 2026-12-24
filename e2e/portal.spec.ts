import path from 'node:path';
import { expect, test, type APIRequestContext } from '@playwright/test';
import { agencyWithProject, inviteAndJoin, type Person } from './helpers';

const screenshot = path.resolve('apps/worker/test/fixtures/screenshot-text.png');

async function call(
  person: Person,
  method: 'post' | 'patch',
  url: string,
  data: Record<string, unknown>,
) {
  const request: APIRequestContext = person.context.request;
  const response = await request[method](`/api/v1${url}`, {
    data,
    headers: { Authorization: `Bearer ${person.accessToken}` },
  });
  expect(response.ok(), `${method} ${url}: ${response.status()}`).toBeTruthy();
  return response.json() as Promise<Record<string, unknown>>;
}

test('the client portal: progress, reopen with a screenshot, mentions, release notes and the map', async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const { owner, projectId } = await agencyWithProject(browser, 'Portal Shop');
  const client = await inviteAndJoin(browser, owner, projectId, 'client_owner', 'Fatima Ali');
  const project = `/projects/${projectId}`;

  const { meeting } = (await call(owner, 'post', `${project}/meetings`, {
    title: '19 Dec demo',
    date: '2026-12-19',
  })) as { meeting: { id: string } };
  for (const title of ['Coupon total is wrong at checkout', 'Add a WhatsApp chat button']) {
    const created = (await call(owner, 'post', `${project}/requests`, {
      title,
      type: title.startsWith('Coupon') ? 'bug' : 'feature',
      meetingId: meeting.id,
    })) as { request: { key: string; version: number } };
    let version = created.request.version;
    for (const status of ['approved', 'in_progress', 'done']) {
      const moved = (await call(owner, 'post', `${project}/requests/${created.request.key}/move`, {
        version,
        status,
      })) as { request: { version: number } };
      version = moved.request.version;
    }
  }

  await test.step('the client sees progress per meeting and what waits for them', async () => {
    const page = client.page;
    await page.goto(`/app/projects/${projectId}`);
    await expect(page.getByText('19 Dec demo')).toBeVisible();
    await expect(page.getByText('2 of 2 done').first()).toBeVisible();
    await expect(page.getByText('Ready for you to check')).toBeVisible();
  });

  await test.step('the client reopens one with a screenshot; the team sees both', async () => {
    const page = client.page;
    await page.getByRole('link', { name: /TK-1 Coupon total is wrong at checkout/ }).click();
    await page.getByRole('button', { name: 'Reopen' }).click();
    const dialog = page.getByRole('dialog', { name: /Reopen TK-1/ });
    await dialog.getByLabel('What needs another look?').fill('The total is still off on mobile');
    await dialog.locator('input[type="file"]').setInputFiles(screenshot);
    await expect(dialog.getByRole('img', { name: /screenshot-text\.png/ })).toBeVisible();
    await dialog.getByRole('button', { name: 'Reopen' }).click();
    await expect(page.getByText('TK-1 was reopened.')).toBeVisible();

    await owner.page.goto(`/app/projects/${projectId}/board?request=TK-1`);
    const sheet = owner.page.getByRole('dialog');
    await expect(sheet.getByText('The total is still off on mobile')).toBeVisible();
    // Checked by OCR first (not financial), then shown to the team.
    await expect(sheet.getByRole('img', { name: 'screenshot-text.png' })).toBeVisible({
      timeout: 30_000,
    });
  });

  await test.step('the PM mentions the client, who is notified', async () => {
    const sheet = owner.page.getByRole('dialog');
    const box = sheet.getByRole('combobox', { name: 'Comment' });
    await box.fill('Thanks ');
    await box.pressSequentially('@Fat');
    await owner.page.getByRole('option', { name: /Fatima Ali/ }).click();
    await box.pressSequentially('we are on it');
    await sheet.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(sheet.getByText('@Fatima Ali', { exact: true })).toBeVisible();
    await expect
      .poll(async () => {
        const response = await client.context.request.get('/api/v1/notifications', {
          headers: { Authorization: `Bearer ${client.accessToken}` },
        });
        const body = (await response.json()) as { notifications: { type: string }[] };
        return body.notifications.some((n) => n.type === 'comment.mentioned');
      })
      .toBe(true);
  });

  await test.step('the client accepts the other one with a note', async () => {
    const page = client.page;
    await page.goto(`/app/projects/${projectId}/board?request=TK-2`);
    await page.getByRole('button', { name: 'Accept' }).click();
    const dialog = page.getByRole('dialog', { name: /Accept TK-2/ });
    await dialog.getByRole('textbox').fill('Works well on my phone, thank you!');
    await dialog.getByRole('button', { name: 'Accept' }).click();
    await expect(page.getByText('TK-2 was accepted.')).toBeVisible();
  });

  await test.step('the PM builds, rewords and publishes release notes; the client reads them', async () => {
    const page = owner.page;
    await page.goto(`/app/projects/${projectId}/releases`);
    await page.getByRole('button', { name: 'Build draft' }).click();
    const line = page.getByLabel('Line for TK-2');
    await expect(line).toHaveValue('Add a WhatsApp chat button');
    // TK-1 was reopened, so it is not finished and stays out.
    await expect(page.getByLabel('Line for TK-1')).toHaveCount(0);
    await line.fill('You can now chat with us on WhatsApp');
    await page.getByRole('button', { name: 'Save draft' }).click();
    await expect(page.getByText('Draft saved.')).toBeVisible();
    await page.getByRole('button', { name: 'Publish' }).click();
    await page.getByRole('alertdialog').getByRole('button', { name: 'Publish' }).click();
    await expect(
      page.getByText('Published. Everyone in the project can read them now.'),
    ).toBeVisible();

    await client.page.goto(`/app/projects/${projectId}/releases`);
    const note = client.page.getByRole('article');
    await expect(note.getByText('You can now chat with us on WhatsApp')).toBeVisible();
    await expect(note.getByRole('link', { name: 'Share on WhatsApp' })).toHaveAttribute(
      'href',
      /^https:\/\/wa\.me\/\?text=/,
    );
    await expect(client.page.getByText('New release notes')).toHaveCount(0);
  });

  await test.step('the map lists requests with their details', async () => {
    const page = client.page;
    await page.goto(`/app/projects/${projectId}/map`);
    await page.getByRole('button', { name: 'List' }).click();
    await page.getByRole('button', { name: /TK-2 Add a WhatsApp chat button/ }).click();
    const details = page.getByRole('complementary', { name: 'Selected item' });
    await expect(details.getByRole('link', { name: 'Open request' })).toBeVisible();
    await expect(details.getByText('Client accepted')).toBeVisible();
  });
});
