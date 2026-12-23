import { expect, test } from '@playwright/test';
import { agencyWithProject, inviteAndJoin } from './helpers';

test('changes appear live for everyone, and assignment notifies the developer', async ({
  browser,
}) => {
  const { owner, projectId } = await agencyWithProject(browser, 'Live App');
  const client = await inviteAndJoin(browser, owner, projectId, 'client_owner', 'Fatima Ali');
  const developer = await inviteAndJoin(browser, owner, projectId, 'developer', 'Dev Kumar');
  const board = `/app/projects/${projectId}/board`;

  await client.page.goto(board);
  await expect(client.page.getByText('No requests yet')).toBeVisible();
  await developer.page.goto(board);
  await owner.page.goto(board);

  await test.step('the PM sees who else is here', async () => {
    await expect(owner.page.getByText('2 people here')).toBeVisible();
  });

  await test.step('a new request shows up on the client’s board without a reload', async () => {
    await owner.page.getByRole('button', { name: 'New request' }).first().click();
    const dialog = owner.page.getByRole('dialog');
    await dialog.getByLabel('Title').fill('Speed up the product page');
    await dialog.getByRole('checkbox', { name: /Dev Kumar/ }).check();
    await dialog.getByRole('button', { name: 'Create' }).click();
    await expect(
      client.page.getByRole('button', { name: /Speed up the product page/ }),
    ).toBeVisible();
  });

  await test.step('the assigned developer gets a live notification', async () => {
    const bell = developer.page.getByRole('button', { name: 'Notifications, 1 unread' });
    await expect(bell).toBeVisible();
    await bell.click();
    await developer.page.getByRole('menuitem', { name: /You were assigned TK-1/ }).click();
    await expect(
      developer.page.getByRole('heading', { name: 'Speed up the product page' }),
    ).toBeVisible();
    // The open panel hides the page behind it; close it, and the bell shows nothing unread.
    await developer.page.keyboard.press('Escape');
    await expect(
      developer.page.getByRole('button', { name: 'Notifications', exact: true }),
    ).toBeVisible();
  });

  for (const person of [owner, client, developer]) await person.context.close();
});
