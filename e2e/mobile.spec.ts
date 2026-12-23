import { expect, test, type Page } from '@playwright/test';
import { PASSWORD, uniqueEmail } from './helpers';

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
