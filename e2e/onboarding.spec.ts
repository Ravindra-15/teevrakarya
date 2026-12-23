import { expect, test } from '@playwright/test';
import { PASSWORD, linkFrom, uniqueEmail, waitForEmail } from './helpers';

test('an agency signs up, verifies email, creates a project and a client abroad joins', async ({
  page,
  browser,
}) => {
  const ownerEmail = uniqueEmail('owner');

  await test.step('sign-up applies the India rule to agencies', async () => {
    await page.goto('/');
    await page.getByRole('link', { name: 'Get started' }).first().click();
    await expect(page).toHaveURL(/\/sign-up/);

    await page.getByLabel('Your name').fill('Asha Verma');
    await page.getByLabel('Agency name').fill('Verma Digital');
    await page.getByLabel('Work email').fill(ownerEmail);
    await page.getByLabel('Mobile number').fill('+971 50 123 4567');
    await page.getByLabel('Password', { exact: true }).fill(PASSWORD);
    await page.getByRole('checkbox', { name: /privacy notice/i }).check();
    await page.getByRole('button', { name: 'Create workspace' }).click();
    await expect(page.getByText('India only for now')).toBeVisible();

    await page.getByLabel('Mobile number').fill('98765 43210');
    await page.getByRole('button', { name: 'Create workspace' }).click();
    await expect(page).toHaveURL(/\/app\/projects/);
    await expect(page.getByText('Please verify your email')).toBeVisible();
  });

  await test.step('the emailed link verifies the address', async () => {
    const email = await waitForEmail(ownerEmail, 'Verify your email');
    await page.goto(linkFrom(email));
    await expect(page.getByText('Your email is verified')).toBeVisible();
    await page.getByRole('link', { name: 'Continue' }).click();
    await expect(page.getByRole('heading', { name: 'Projects' })).toBeVisible();
    await expect(page.getByText('Please verify your email')).toBeHidden();
  });

  await test.step('the owner creates a project and invites a client', async () => {
    await page.getByRole('button', { name: 'New project' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Project name').fill('Acme Web');
    await dialog.getByRole('button', { name: 'Create project' }).click();
    await expect(page.getByRole('heading', { name: 'Acme Web' })).toBeVisible();

    await page
      .getByRole('navigation', { name: 'Project sections' })
      .getByRole('link', { name: 'People' })
      .click();
    await page.getByRole('button', { name: 'Invite people' }).first().click();
  });

  const clientEmail = uniqueEmail('client');
  await test.step('the invite goes out as a client owner', async () => {
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Email').fill(clientEmail);
    await dialog.getByRole('button', { name: 'Send invite' }).click();
    await expect(page.getByText(clientEmail, { exact: true })).toBeVisible();
  });

  await test.step('a client in Dubai joins from the link with a UAE number', async () => {
    const invite = await waitForEmail(clientEmail, 'invited you to Acme Web');
    const clientContext = await browser.newContext();
    const client = await clientContext.newPage();
    await client.goto(linkFrom(invite));

    await expect(client.getByRole('heading', { name: 'Join Acme Web' })).toBeVisible();
    await client.getByLabel('Your name').fill('Fatima Ali');
    await client.getByLabel('Create a password').fill(PASSWORD);
    await client.getByLabel('Country code').selectOption('AE');
    await client.getByLabel('Phone').fill('50 123 4567');
    await client.getByLabel('Your timezone').selectOption('Asia/Dubai');
    await client.getByRole('checkbox', { name: /privacy notice/i }).check();
    await client.getByRole('button', { name: 'Create account and join' }).click();

    await expect(client.getByRole('heading', { name: 'Acme Web' })).toBeVisible();
    await expect(client.getByText('Client owner').first()).toBeVisible();
    // Client owners see budget status; clients never see the team's email addresses.
    await expect(client.getByText('Budget status')).toBeVisible();
    await client
      .getByRole('navigation', { name: 'Project sections' })
      .getByRole('link', { name: 'People' })
      .click();
    await expect(client.getByText('Asha Verma')).toBeVisible();
    await expect(client.getByText(ownerEmail)).toHaveCount(0);
    await clientContext.close();
  });
});
