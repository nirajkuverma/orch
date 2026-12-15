import { Router } from 'express';
import { z } from 'zod';
import { badRequest } from '@orch/shared';
import { asyncHandler } from '../../middleware/common.js';
import { requireAuth, requireCsrf } from '../middleware.js';

const CreateBody = z.object({
  name: z.string().min(1).max(190),
  slug: z
    .string()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'slug must be kebab-case'),
  timezone: z.string().optional(),
});

export function workspaceRoutes(): Router {
  const r = Router();

  r.get(
    '/workspaces',
    requireAuth,
    asyncHandler(async (req, res) => {
      const memberships = await req.services.auth.membershipsOf(req.auth!.user.id);
      res.json({ ok: true, memberships });
    }),
  );

  r.post(
    '/workspaces',
    requireAuth,
    requireCsrf,
    asyncHandler(async (req, res) => {
      const parsed = CreateBody.safeParse(req.body);
      if (!parsed.success) {
        throw badRequest(
          'invalid_request',
          'Invalid workspace',
          parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
        );
      }
      const ws = await req.services.workspaces.create({
        ...parsed.data,
        ownerUserId: req.auth!.user.id,
      });
      await req.services.audit.record({
        workspaceId: ws.id,
        userId: req.auth!.user.id,
        action: 'workspace.create',
        targetType: 'workspace',
        targetId: ws.id,
      });
      res.status(201).json({ ok: true, workspace: ws });
    }),
  );

  return r;
}
