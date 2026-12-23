import type { UserDoc } from '../models/user.model';

export interface AuthContext {
  userId: string;
  sessionId: string;
  user: UserDoc;
}

declare module 'express-serve-static-core' {
  interface Request {
    /** Set by requireAuth. */
    auth?: AuthContext;
  }
}
