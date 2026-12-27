import { Router } from 'express';
import { randomInt } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import { z } from 'zod';
import { badRequest, notFound } from '@orch/shared';
import { selectById } from '../../../db/returning.js';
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

/** Generate an 8-digit numeric widget key (10000000–99999999). */
function generate8DigitKey(): string {
  return String(randomInt(10_000_000, 100_000_000));
}

/** MySQL duplicate-key error (ER_DUP_ENTRY / errno 1062). */
function isUniqueViolation(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { code?: string; errno?: number };
  return e.code === 'ER_DUP_ENTRY' || e.errno === 1062;
}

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
      // 8-digit numeric keys collide (only ~90M values) and the column is UNIQUE,
      // so retry a few times before giving up.
      let row: typeof widgetKeys.$inferSelect | undefined;
      for (let attempt = 0; attempt < 10 && !row; attempt++) {
        const id = uuidv7();
        try {
          await req.services.db.insert(widgetKeys).values({
            id,
            workspaceId: currentWorkspaceId(req),
            publicKey: generate8DigitKey(),
            allowedOriginsJson: parsed.data.allowedOrigins,
            isServerKey: parsed.data.isServerKey ?? false,
          });
          row = await selectById(req.services.db, widgetKeys, id);
        } catch (err) {
          if (!isUniqueViolation(err) || attempt === 9) throw err;
        }
      }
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
      const keyId = String(req.params.id);
      const cond = and(eq(widgetKeys.workspaceId, wsId), eq(widgetKeys.id, keyId));
      const existing = await req.services.db
        .select({ id: widgetKeys.id })
        .from(widgetKeys)
        .where(cond)
        .limit(1);
      if (!existing[0]) throw notFound('not_found', 'Widget key not found');
      if (Object.keys(set).length > 0) await req.services.db.update(widgetKeys).set(set).where(cond);
      const row = await selectById(req.services.db, widgetKeys, keyId);
      res.json({ ok: true, key: row });
    }),
  );

  return r;
}
