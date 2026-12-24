#!/usr/bin/env node
/**
 * Teevrakarya MCP server (stdio). Add it to Claude Desktop, VS Code or Cursor:
 *   command: node, args: [<path>/apps/mcp/dist/index.js]
 *   env: TEEVRAKARYA_URL (your Teevrakarya address), TEEVRAKARYA_TOKEN (a personal access token)
 *
 * It stores nothing and has no rights of its own: every call goes to the normal API with your
 * token, which is read-only or read-write, expires after 30 days and can be revoked any time.
 * stdout carries the MCP protocol, so all messages go to stderr.
 */
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { MCP_TOKEN_PATTERN } from '@teevrakarya/shared';
import { checkBaseUrl, createApiClient } from './api';
import { createTeevrakaryaServer } from './server';

function fail(message: string): never {
  process.stderr.write(`teevrakarya-mcp: ${message}\n`);
  process.exit(1);
}

const baseUrl = process.env.TEEVRAKARYA_URL ?? 'http://localhost:4000';
const token = process.env.TEEVRAKARYA_TOKEN?.trim() ?? '';
if (!MCP_TOKEN_PATTERN.test(token)) {
  fail(
    'Set TEEVRAKARYA_TOKEN to a personal access token (Account → AI assistants in Teevrakarya).',
  );
}
try {
  checkBaseUrl(baseUrl);
} catch (error) {
  fail(error instanceof Error ? error.message : 'TEEVRAKARYA_URL is not valid.');
}

const server = createTeevrakaryaServer(createApiClient({ baseUrl, token }), {
  webUrl: process.env.TEEVRAKARYA_WEB_URL ?? baseUrl,
});
await server.connect(new StdioServerTransport());
process.stderr.write(`teevrakarya-mcp: connected to ${baseUrl}\n`);
