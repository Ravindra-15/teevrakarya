/**
 * Teevrakarya MCP server: built in Phase 8 with the official MCP TypeScript SDK.
 *
 * Design (see docs/PROJECT_PLAN.md section 9):
 * - It calls the normal API with the user's personal access token.
 * - It stores no data and has no rights beyond the token's owner.
 * - Tokens are hashed at rest, read-only or read-write, expire after 30 days and can be revoked.
 * - Every call is logged in the audit log as "via MCP".
 */
export const MCP_SERVER_PLANNED_FOR_PHASE = 8;
