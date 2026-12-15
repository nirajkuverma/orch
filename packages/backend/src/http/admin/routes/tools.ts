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
import { ToolRunner } from '../../../domain/tools/runner.js';
import { getBuiltins } from '../../../domain/tools/builtins.js';

const Gating = z
  .object({
    min_turn: z.number().int().optional(),
    hide_after_turn: z.number().int().optional(),
    require_flags: z.array(z.string()).optional(),
    require_any_flag: z.array(z.string()).optional(),
  })
  .optional();

const ToolBody = z.object({
  name: z.string(),
  description: z.string().optional(),
  parametersSchema: z.object({}).passthrough(),
  kind: z.enum(['builtin', 'webhook']),
  builtinHandler: z.string().optional(),
  webhookUrl: z.string().url().optional(),
  timeoutMs: z.number().int().min(100).max(30000).optional(),
  maxOutputChars: z.number().int().min(100).max(100000).optional(),
  gating: Gating,
  idempotent: z.boolean().optional(),
  receivesPii: z.boolean().optional(),
  sideEffects: z.boolean().optional(),
  isEnabled: z.boolean().optional(),
  sortOrder: z.number().int().optional(),
});

export function toolsRoutes(): Router {
  const r = Router();

  r.get(
    '/tools',
    requireAuth,
    requireWorkspace,
    requireRole('viewer'),
    asyncHandler(async (req, res) => {
      res.json({ ok: true, tools: await req.services.tools.list(currentWorkspaceId(req)) });
    }),
  );

  r.post(
    '/tools',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const parsed = ToolBody.safeParse(req.body);
      if (!parsed.success) {
        throw badRequest(
          'invalid_request',
          'Invalid tool',
          parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
        );
      }
      const wsId = currentWorkspaceId(req);
      const row = await req.services.tools.create(wsId, parsed.data, req.auth!.user.id);
      await req.services.audit.record({
        workspaceId: wsId,
        userId: req.auth!.user.id,
        action: 'tool.create',
        targetType: 'tool',
        targetId: row.id,
      });
      res.status(201).json({ ok: true, tool: row });
    }),
  );

  r.patch(
    '/tools/:id',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const parsed = ToolBody.safeParse(req.body);
      if (!parsed.success) throw badRequest('invalid_request', 'Invalid tool');
      const row = await req.services.tools.update(
        currentWorkspaceId(req),
        String(req.params.id),
        parsed.data,
        req.auth!.user.id,
      );
      res.json({ ok: true, tool: row });
    }),
  );

  r.delete(
    '/tools/:id',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      await req.services.tools.remove(currentWorkspaceId(req), String(req.params.id));
      res.json({ ok: true });
    }),
  );

  r.post(
    '/tools/:id/rotate-secret',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const secret = await req.services.tools.rotateSecret(
        currentWorkspaceId(req),
        String(req.params.id),
        req.auth!.user.id,
      );
      res.json({ ok: true, secret }); // shown once
    }),
  );

  r.get(
    '/tools/:id/revisions',
    requireAuth,
    requireWorkspace,
    requireRole('viewer'),
    asyncHandler(async (req, res) => {
      res.json({ ok: true, revisions: await req.services.tools.revisions(String(req.params.id)) });
    }),
  );

  // Test box: run the tool with sample arguments against a throwaway session.
  r.post(
    '/tools/:id/test',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('editor'),
    asyncHandler(async (req, res) => {
      const wsId = currentWorkspaceId(req);
      const tool = await req.services.tools.get(wsId, String(req.params.id));
      if (!tool) throw notFound('not_found', 'Tool not found');
      const settings = await req.services.settings.get(wsId);
      const runner = new ToolRunner(req.services.db);
      const out = await runner.run({
        workspaceId: wsId,
        call: {
          call_id: 'test',
          name: tool.name,
          arguments: JSON.stringify(req.body?.arguments ?? {}),
        },
        offeredToolNames: [tool.name],
        ctx: {
          workspaceId: wsId,
          sessionId: 'test-session',
          turnNo: 1,
          flags: {},
          allowHosts: settings.provider_host_allowlist,
        },
        builtins: getBuiltins(),
        persist: false,
      });
      res.json({ ok: true, result: out.envelope, durationMs: out.durationMs });
    }),
  );

  return r;
}
