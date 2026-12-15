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

/** Resolved widget-key context for public API requests. */
export interface WidgetContext {
  workspaceId: string;
  keyId: string;
  isServerKey: boolean;
  allowedOrigins: string[];
  origin?: string;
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
      /** Present on public /v1/widget routes once the key is resolved. */
      widget?: WidgetContext;
    }
  }
}

export {};
