import type { McpScope } from '@teevrakarya/shared';
import type { UserDoc } from '../models/user.model';
import type { ProjectAccess } from '../services/access';

export interface AuthContext {
  userId: string;
  /** Empty for personal access tokens (they have no browser session). */
  sessionId: string;
  user: UserDoc;
  /** Set when the call uses a personal access token (the MCP server). */
  mcp?: { tokenId: string; scope: McpScope; projectIds: string[] };
}

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by requireAuth. */
    auth?: AuthContext;
    /** Set by loadProjectAccess: the project and the caller's role in it. */
    project?: ProjectAccess;
  }
}
