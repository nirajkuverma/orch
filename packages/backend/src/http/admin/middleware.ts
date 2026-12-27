import type { Request, Response, NextFunction, RequestHandler } from 'express';
import * as cookie from 'cookie';
import { forbidden, unauthorized, roleAtLeast, type Role } from '@orch/shared';
import { loadEnv } from '../../config/env.js';
import { getSession } from '../../domain/auth/sessions.js';
import { asyncHandler } from '../middleware/common.js';

/** Require a valid admin session cookie; attaches req.auth. */
export const requireAuth: RequestHandler = asyncHandler(async (req, _res, next) => {
  const env = loadEnv();
  const cookies = cookie.parse(req.headers.cookie ?? '');
  const sid = cookies[env.SESSION_COOKIE_NAME];
  if (!sid) throw unauthorized();
  const session = await getSession(req.services.db, sid);
  if (!session) throw unauthorized();
  const user = await req.services.auth.getUser(session.userId);
  if (!user) throw unauthorized();
  req.auth = { user, sid, csrfToken: session.csrfToken };
  next();
});

/** Double-submit CSRF check for mutating requests (spec §16.4). */
export const requireCsrf: RequestHandler = (req: Request, _res: Response, next: NextFunction) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const header = req.headers['x-csrf-token'];
  if (!req.auth || !header || header !== req.auth.csrfToken) {
    throw forbidden('csrf_failed', 'Invalid or missing CSRF token');
  }
  next();
};

/**
 * Resolve the active workspace from the `X-Workspace-Id` header (or :wsId param)
 * and verify the user is a member. Attaches req.auth.workspaceId and role.
 */
export const requireWorkspace: RequestHandler = asyncHandler(async (req, _res, next) => {
  if (!req.auth) throw unauthorized();
  const workspaceId =
    (req.headers['x-workspace-id'] as string | undefined) ??
    (req.params.wsId as string | undefined);
  if (!workspaceId) throw forbidden('workspace_required', 'No workspace selected');
  const role = await req.services.auth.roleIn(req.auth.user.id, workspaceId);
  if (!role) throw forbidden('not_a_member', 'Not a member of this workspace');
  req.auth.workspaceId = workspaceId;
  req.auth.role = role;
  next();
});

/** Require the member's role to be at least `min`. */
export function requireRole(min: Role): RequestHandler {
  return (req: Request, _res: Response, next: NextFunction) => {
    const role = req.auth?.role;
    if (!role || !roleAtLeast(role, min)) {
      throw forbidden('insufficient_role', `Requires role ${min} or higher`);
    }
    next();
  };
}

export function currentWorkspaceId(req: Request): string {
  const id = req.auth?.workspaceId;
  if (!id) throw forbidden('workspace_required', 'No workspace selected');
  return id;
}
