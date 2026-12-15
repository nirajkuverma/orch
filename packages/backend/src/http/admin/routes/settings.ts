import { Router } from 'express';
import { asyncHandler } from '../../middleware/common.js';
import {
  requireAuth,
  requireCsrf,
  requireWorkspace,
  requireRole,
  currentWorkspaceId,
} from '../middleware.js';

export function settingsRoutes(): Router {
  const r = Router();

  // Any member (viewer+) may read settings.
  r.get(
    '/settings',
    requireAuth,
    requireWorkspace,
    asyncHandler(async (req, res) => {
      const wsId = currentWorkspaceId(req);
      const values = await req.services.settings.get(wsId);
      res.json({ ok: true, settings: values });
    }),
  );

  // Only admin+ may change settings (spec §14.1).
  r.patch(
    '/settings',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const wsId = currentWorkspaceId(req);
      const patch = (req.body ?? {}) as Record<string, unknown>;
      const updated = await req.services.settings.patch(wsId, patch, req.auth!.user.id);
      await req.services.audit.record({
        workspaceId: wsId,
        userId: req.auth!.user.id,
        action: 'settings.patch',
        targetType: 'settings',
        targetId: wsId,
        diff: { keys: Object.keys(patch) },
        ipHash: req.ipHash,
      });
      res.json({ ok: true, settings: updated });
    }),
  );

  return r;
}
