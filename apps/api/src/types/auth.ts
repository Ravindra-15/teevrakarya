import type { UserDoc } from '../models/user.model';
import type { ProjectAccess } from '../services/access';

export interface AuthContext {
  userId: string;
  sessionId: string;
  user: UserDoc;
}

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by requireAuth. */
    auth?: AuthContext;
    /** Set by loadProjectAccess: the project and the caller's role in it. */
    project?: ProjectAccess;
  }
}
