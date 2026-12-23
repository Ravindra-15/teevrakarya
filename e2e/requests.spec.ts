import { expect, test } from '@playwright/test';
import { agencyWithProject, inviteAndJoin } from './helpers';

test('a client request goes from feedback to work, and team notes stay private', async ({
  browser,
}) => {
  const { owner, projectId } = await agencyWithProject(browser, 'Shop App');
  const clientOwner = await inviteAndJoin(browser, owner, projectId, 'client_owner', 'Fatima Ali');
  const clientMember = await inviteAndJoin(browser, owner, projectId, 'client_member', 'Omar Khan');
  const developer = await inviteAndJoin(browser, owner, projectId, 'developer', 'Dev Kumar');
  const board = `/app/projects/${projectId}/board`;

  await test.step('a client member sends a request', async () => {
    const page = clientMember.page;
    await page.goto(board);
    await page.getByRole('button', { name: 'New request' }).first().click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Title').fill('Coupon total is wrong at checkout');
    await dialog.getByRole('button', { name: 'Create' }).click();
    await expect(
      page.getByRole('heading', { name: 'Coupon total is wrong at checkout' }),
    ).toBeVisible();
    await expect(page.getByText('Waiting for the client owner to confirm')).toBeVisible();
  });

  await test.step('the client owner confirms it', async () => {
    const page = clientOwner.page;
    await page.goto(`${board}?request=TK-1`);
    await page.getByRole('button', { name: 'Confirm for the team' }).click();
    await expect(page.getByText('Waiting for the client owner to confirm')).toBeHidden();
  });

  await test.step('the PM approves it and assigns the developer', async () => {
    const page = owner.page;
    await page.goto(`${board}?request=TK-1`);
    await page.getByRole('button', { name: 'Approve' }).click();
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByText('Approved', { exact: true }).first()).toBeVisible();
    await sheet.getByRole('button', { name: 'Assign' }).click();
    await page.getByRole('menuitemcheckbox', { name: /Dev Kumar/ }).click();
    await page.keyboard.press('Escape');
    await expect(sheet.getByText('Dev Kumar', { exact: true })).toBeVisible();
  });

  await test.step('the developer moves their card and leaves a team-only note', async () => {
    const page = developer.page;
    await page.goto(`${board}?request=TK-1`);
    const sheet = page.getByRole('dialog');
    await sheet.getByLabel('Move to').selectOption('in_progress');
    await expect(sheet.getByText('In progress', { exact: true }).first()).toBeVisible();
    await sheet.getByRole('tab', { name: /Team only/ }).click();
    await sheet.getByLabel('Team-only comment').fill('Rounding bug in the coupon service.');
    await sheet.getByRole('button', { name: 'Send' }).click();
    await expect(sheet.getByText('Rounding bug in the coupon service.')).toBeVisible();
  });

  await test.step('the client sees the progress but never the team note', async () => {
    const page = clientMember.page;
    await page.goto(`${board}?request=TK-1`);
    const sheet = page.getByRole('dialog');
    await expect(sheet.getByText('In progress', { exact: true }).first()).toBeVisible();
    await expect(sheet.getByRole('tab', { name: /Team only/ })).toHaveCount(0);
    await expect(page.getByText('Rounding bug in the coupon service.')).toHaveCount(0);
  });

  for (const person of [owner, clientOwner, clientMember, developer]) await person.context.close();
});
