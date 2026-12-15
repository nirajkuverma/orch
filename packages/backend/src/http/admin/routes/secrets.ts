import { Router } from 'express';
import { z } from 'zod';
import { badRequest } from '@orch/shared';
import { asyncHandler } from '../../middleware/common.js';
import {
  requireAuth,
  requireCsrf,
  requireWorkspace,
  requireRole,
  currentWorkspaceId,
} from '../middleware.js';

const PutBody = z.object({ value: z.string().min(1) });

export function secretsRoutes(): Router {
  const r = Router();

  // Names only — never values (spec §16.2).
  r.get(
    '/secrets',
    requireAuth,
    requireWorkspace,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const wsId = currentWorkspaceId(req);
      const names = await req.services.secrets.listNames(wsId);
      res.json({ ok: true, names });
    }),
  );

  r.put(
    '/secrets/:name',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const wsId = currentWorkspaceId(req);
      const parsed = PutBody.safeParse(req.body);
      if (!parsed.success) throw badRequest('invalid_request', 'Missing secret value');
      const name = String(req.params.name);
      await req.services.secrets.put(wsId, name, parsed.data.value, req.auth!.user.id);
      await req.services.audit.record({
        workspaceId: wsId,
        userId: req.auth!.user.id,
        action: 'secret.put',
        targetType: 'secret',
        targetId: name,
        ipHash: req.ipHash,
      });
      res.json({ ok: true, name });
    }),
  );

  r.delete(
    '/secrets/:name',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const wsId = currentWorkspaceId(req);
      const name = String(req.params.name);
      await req.services.secrets.remove(wsId, name);
      await req.services.audit.record({
        workspaceId: wsId,
        userId: req.auth!.user.id,
        action: 'secret.delete',
        targetType: 'secret',
        targetId: name,
        ipHash: req.ipHash,
      });
      res.json({ ok: true });
    }),
  );

  return r;
}
