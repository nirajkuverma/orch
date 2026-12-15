import { Router } from 'express';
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
import { PRESETS } from '../../../domain/provider/presets.js';

const HeaderRow = z.object({
  key: z.string(),
  value: z.string(),
  enabled: z.boolean().default(true),
  is_secret: z.boolean().optional(),
});

const ResponseMap = z
  .object({
    style: z.enum(['responses', 'chat', 'messages']),
  })
  .passthrough();

const ProfileBody = z.object({
  name: z.string().min(1).max(190),
  method: z.enum(['POST', 'PUT', 'PATCH', 'GET']).optional(),
  url: z.string().min(1),
  headers: z.array(HeaderRow).optional(),
  bodyTemplate: z.string().min(1),
  responseMap: ResponseMap,
  style: z.enum(['responses', 'chat', 'messages']).optional(),
  memoryMode: z.enum(['stateless', 'stateful']).optional(),
  instructions: z.string().optional(),
  maxRounds: z.number().int().min(1).max(20).optional(),
  maxSeconds: z.number().int().min(5).max(120).optional(),
  maxOutputTokens: z.number().int().min(100).max(32000).optional(),
  maxToolCalls: z.number().int().min(1).max(50).optional(),
  historyWindow: z.number().int().min(2).max(100).optional(),
  priceInPerMillion: z.number().int().min(0).optional(),
  priceOutPerMillion: z.number().int().min(0).optional(),
});

export function providerRoutes(): Router {
  const r = Router();

  r.get(
    '/provider/presets',
    requireAuth,
    requireWorkspace,
    requireRole('admin'),
    (_req, res) => res.json({ ok: true, presets: PRESETS }),
  );

  r.get(
    '/profiles',
    requireAuth,
    requireWorkspace,
    requireRole('viewer'),
    asyncHandler(async (req, res) => {
      const list = await req.services.provider.list(currentWorkspaceId(req));
      res.json({ ok: true, profiles: list });
    }),
  );

  r.get(
    '/profiles/:id',
    requireAuth,
    requireWorkspace,
    requireRole('viewer'),
    asyncHandler(async (req, res) => {
      const row = await req.services.provider.get(currentWorkspaceId(req), String(req.params.id));
      if (!row) throw notFound('not_found', 'Profile not found');
      res.json({ ok: true, profile: row });
    }),
  );

  r.post(
    '/profiles',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const parsed = ProfileBody.safeParse(req.body);
      if (!parsed.success) {
        throw badRequest(
          'invalid_request',
          'Invalid profile',
          parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
        );
      }
      const wsId = currentWorkspaceId(req);
      const row = await req.services.provider.create(wsId, parsed.data, req.auth!.user.id);
      await req.services.audit.record({
        workspaceId: wsId,
        userId: req.auth!.user.id,
        action: 'provider.create',
        targetType: 'provider_profile',
        targetId: row.id,
      });
      res.status(201).json({ ok: true, profile: row });
    }),
  );

  r.patch(
    '/profiles/:id',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const parsed = ProfileBody.safeParse(req.body);
      if (!parsed.success) {
        throw badRequest(
          'invalid_request',
          'Invalid profile',
          parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
        );
      }
      const wsId = currentWorkspaceId(req);
      const row = await req.services.provider.update(
        wsId,
        String(req.params.id),
        parsed.data,
        req.auth!.user.id,
      );
      res.json({ ok: true, profile: row });
    }),
  );

  r.post(
    '/profiles/:id/activate',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const wsId = currentWorkspaceId(req);
      await req.services.provider.activate(wsId, String(req.params.id));
      await req.services.audit.record({
        workspaceId: wsId,
        userId: req.auth!.user.id,
        action: 'provider.activate',
        targetType: 'provider_profile',
        targetId: String(req.params.id),
      });
      res.json({ ok: true });
    }),
  );

  r.post(
    '/profiles/:id/send',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const message = typeof req.body?.message === 'string' ? req.body.message : 'Hello';
      const result = await req.services.provider.sendOnce(
        currentWorkspaceId(req),
        String(req.params.id),
        message,
      );
      res.json({ ok: true, result });
    }),
  );

  return r;
}
