import type { Role } from '@orch/shared';
import type { Services } from './services.js';
import type { AuthedUser } from '../domain/auth/service.js';

/** Request-scoped authentication/authorization state. */
export interface RequestAuth {
  user: AuthedUser;
  sid: string;
  csrfToken: string;
  /** Present once a workspace has been resolved and membership checked. */
  workspaceId?: string;
  role?: Role;
}

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      services: Services;
      requestId: string;
      auth?: RequestAuth;
      /** Hashed client IP for audit, when storing is enabled. */
      ipHash?: string | null;
    }
  }
}

export {};
