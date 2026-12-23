import { expect, test, type Page } from '@playwright/test';
import { PASSWORD, agencyWithProject, uniqueEmail } from './helpers';

async function horizontalOverflow(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
}

test.use({ viewport: { width: 360, height: 740 } });

test('public pages fit a 360 px phone without sideways scrolling', async ({ page }) => {
  for (const path of ['/', '/sign-up', '/sign-in', '/privacy', '/india-only']) {
    await page.goto(path);
    await expect(page.locator('main')).toBeVisible();
    expect(await horizontalOverflow(page), path).toBeLessThanOrEqual(0);
  }
});

test('the app menu works on a phone', async ({ page }) => {
  const response = await page.request.post('/api/v1/auth/register', {
    data: {
      name: 'Mobile User',
      email: uniqueEmail('mobile'),
      agencyName: 'Pocket Studio',
      phone: '9876543210',
      password: PASSWORD,
      consent: true,
    },
  });
  expect(response.ok()).toBeTruthy();

  await page.goto('/app/projects');
  await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

  await page.getByRole('button', { name: 'Open menu' }).click();
  const menu = page.getByRole('dialog');
  await expect(menu.getByRole('link', { name: 'Account' })).toBeVisible();
  await menu.getByRole('link', { name: 'Account' }).click();
  await expect(page.getByRole('heading', { name: 'Account' })).toBeVisible();
  await expect(menu).toBeHidden();
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
});

test('the board works on a phone: columns scroll inside the board and cards open full-screen', async ({
  browser,
}) => {
  const { owner, projectId } = await agencyWithProject(browser, 'Pocket App');
  const created = await owner.context.request.post(`/api/v1/projects/${projectId}/requests`, {
    data: { title: 'Make the menu bigger on phones', type: 'change' },
    headers: { Authorization: `Bearer ${owner.accessToken}` },
  });
  expect(created.ok()).toBeTruthy();

  const page = owner.page;
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`/app/projects/${projectId}/board`);
  await expect(page.getByRole('heading', { name: 'Requested' })).toBeVisible();
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

  await page.getByRole('button', { name: /Make the menu bigger on phones/ }).click();
  const sheet = page.getByRole('dialog');
  await expect(
    sheet.getByRole('heading', { name: 'Make the menu bigger on phones' }),
  ).toBeVisible();
  const box = await sheet.boundingBox();
  expect(box?.width).toBeGreaterThanOrEqual(355);
  await owner.context.close();
});

test('sending feedback and checking drafts works on a phone', async ({ browser }) => {
  const { owner, projectId } = await agencyWithProject(browser, 'Pocket Feedback');
  const page = owner.page;
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goto(`/app/projects/${projectId}/feedback`);
  await expect(page.getByRole('heading', { name: 'Send feedback' })).toBeVisible();
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);

  await page.getByLabel('Notes').fill('- Make the menu bigger\n- Add a call button');
  await page.getByRole('button', { name: 'Send feedback' }).click();
  await expect(page.getByRole('heading', { name: /^Drafts/ })).toBeVisible({ timeout: 30_000 });
  expect(await horizontalOverflow(page)).toBeLessThanOrEqual(0);
  await owner.context.close();
});
