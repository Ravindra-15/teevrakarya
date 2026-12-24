import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { expect, test } from '@playwright/test';
import { agencyWithProject } from './helpers';

const server = path.resolve('apps/mcp/src/index.ts');
const textOf = (result: CallToolResult) =>
  result.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n');

test('a personal access token lets an AI assistant work through the MCP server, until it is revoked', async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const { owner, projectId } = await agencyWithProject(browser, 'MCP Shop');
  const created = await owner.context.request.post(`/api/v1/projects/${projectId}/requests`, {
    data: { title: 'Add a WhatsApp chat button', type: 'feature' },
    headers: { Authorization: `Bearer ${owner.accessToken}` },
  });
  expect(created.status()).toBe(201);
  const page = owner.page;

  let token = '';
  await test.step('create a read-and-write token in Account settings; it is shown once', async () => {
    await page.goto('/app/account');
    await page.getByRole('tab', { name: 'AI assistants' }).click();
    await page.getByRole('button', { name: 'Create a token' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name').fill('Claude Desktop');
    await dialog.getByRole('radio', { name: /Read and write/ }).check();
    await dialog.getByRole('button', { name: 'Create token' }).click();
    const field = dialog.getByLabel('Personal access token');
    await expect(field).toHaveValue(/^tkp_/);
    token = await field.inputValue();
    await expect(dialog.getByText('"TEEVRAKARYA_TOKEN"')).toBeVisible();
    await dialog.getByRole('button', { name: 'Done' }).click();
    await expect(page.getByRole('listitem').filter({ hasText: 'Claude Desktop' })).toBeVisible();
  });

  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', 'tsx', server],
    env: {
      ...(process.env as Record<string, string>),
      TEEVRAKARYA_URL: 'http://localhost:5174',
      TEEVRAKARYA_TOKEN: token,
    },
    stderr: 'pipe',
  });
  const client = new Client({ name: 'e2e-assistant', version: '1.0.0' });
  await client.connect(transport);
  const call = async (name: string, args: Record<string, unknown> = {}) =>
    (await client.callTool({ name, arguments: args })) as CallToolResult;

  try {
    await test.step('the assistant reads the project and moves a card, as the owner', async () => {
      expect(textOf(await call('list_projects'))).toContain('MCP Shop');
      expect(textOf(await call('get_request', { key: 'TK-1' }))).toContain(
        'TK-1: Add a WhatsApp chat button',
      );
      expect(textOf(await call('update_status', { key: 'TK-1', status: 'approved' }))).toBe(
        'TK-1 is now Approved.',
      );
      expect(
        textOf(await call('add_comment', { key: 'TK-1', body: 'Approved by my assistant' })),
      ).toContain('Comment added to TK-1');
    });

    await test.step('the web app shows the change, marked "via MCP" in the history', async () => {
      await page.goto(`/app/projects/${projectId}/board?request=TK-1`);
      await expect(page.getByRole('dialog').getByText('Approved by my assistant')).toBeVisible();
      await page.goto(`/app/projects/${projectId}/history`);
      await expect(page.getByText('via MCP').first()).toBeVisible();
    });

    await test.step('revoking the token stops the assistant at once', async () => {
      await page.goto('/app/account');
      await page.getByRole('tab', { name: 'AI assistants' }).click();
      await page.getByRole('button', { name: 'Activity' }).click();
      await expect(page.getByText(/POST \/projects\/.+\/move/)).toBeVisible();
      await page.getByRole('button', { name: 'Revoke' }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Revoke' }).click();
      await expect(page.getByText('Token revoked.')).toBeVisible();
      const refused = await call('list_projects');
      expect(refused.isError).toBe(true);
      expect(textOf(refused)).toMatch(/not valid any more/);
    });
  } finally {
    await client.close();
  }
});
