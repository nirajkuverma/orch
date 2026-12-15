import { Router } from 'express';
import { randomBytes } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { badRequest, notFound } from '@orch/shared';
import { asyncHandler } from '../../middleware/common.js';
import {
  requireAuth,
  requireCsrf,
  requireWorkspace,
  requireRole,
  currentWorkspaceId,
} from '../middleware.js';
import { widgetKeys } from '../../../db/schema.js';

const CreateKey = z.object({
  allowedOrigins: z.array(z.string()).default([]),
  isServerKey: z.boolean().optional(),
});

/** Install screen: widget keys + allowed origins (spec §14.1, §12.5). */
export function installRoutes(): Router {
  const r = Router();

  r.get(
    '/widget-keys',
    requireAuth,
    requireWorkspace,
    requireRole('viewer'),
    asyncHandler(async (req, res) => {
      const rows = await req.services.db
        .select()
        .from(widgetKeys)
        .where(eq(widgetKeys.workspaceId, currentWorkspaceId(req)));
      res.json({ ok: true, keys: rows });
    }),
  );

  r.post(
    '/widget-keys',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const parsed = CreateKey.safeParse(req.body);
      if (!parsed.success) throw badRequest('invalid_body', 'Invalid widget key body');
      const publicKey = `pk_${randomBytes(18).toString('base64url')}`;
      const [row] = await req.services.db
        .insert(widgetKeys)
        .values({
          workspaceId: currentWorkspaceId(req),
          publicKey,
          allowedOriginsJson: parsed.data.allowedOrigins,
          isServerKey: parsed.data.isServerKey ?? false,
        })
        .returning();
      res.status(201).json({ ok: true, key: row });
    }),
  );

  r.patch(
    '/widget-keys/:id',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const body = z
        .object({ allowedOrigins: z.array(z.string()).optional(), isActive: z.boolean().optional() })
        .safeParse(req.body);
      if (!body.success) throw badRequest('invalid_body', 'Invalid body');
      const wsId = currentWorkspaceId(req);
      const set: Partial<typeof widgetKeys.$inferInsert> = {};
      if (body.data.allowedOrigins !== undefined) set.allowedOriginsJson = body.data.allowedOrigins;
      if (body.data.isActive !== undefined) set.isActive = body.data.isActive;
      const [row] = await req.services.db
        .update(widgetKeys)
        .set(set)
        .where(and(eq(widgetKeys.workspaceId, wsId), eq(widgetKeys.id, String(req.params.id))))
        .returning();
      if (!row) throw notFound('not_found', 'Widget key not found');
      res.json({ ok: true, key: row });
    }),
  );

  return r;
}
