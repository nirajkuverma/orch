import { Router } from 'express';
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
import { sessions, messages, traces, toolRuns } from '../../../db/schema.js';
import { ReportsService } from '../../../domain/reports/service.js';
import { eraseVisitor } from '../../../domain/privacy/service.js';

const EraseBody = z
  .object({
    session_public_id: z.string().min(1).optional(),
    email: z.string().email().optional(),
    ip_hash: z.string().min(1).optional(),
  })
  .refine((b) => b.session_public_id || b.email || b.ip_hash, {
    message: 'Provide a session id, email, or IP hash',
  });

/**
 * Admin observability & reporting routes (spec §14.4, §15.3): conversation
 * list and full timeline (items + redacted traces + tool runs), leads, and
 * summary / unanswered reports. Read paths need viewer; lead edits need editor.
 */
export function observabilityRoutes(): Router {
  const r = Router();

  r.get(
    '/conversations',
    requireAuth,
    requireWorkspace,
    requireRole('viewer'),
    asyncHandler(async (req, res) => {
      const reports = new ReportsService(req.services.db);
      const list = await reports.recentSessions(currentWorkspaceId(req), 100);
      res.json({ ok: true, sessions: list });
    }),
  );

  // Full timeline for one conversation: items in order, every provider round
  // (redacted request, latency, tokens), and tool runs.
  r.get(
    '/conversations/:id',
    requireAuth,
    requireWorkspace,
    requireRole('viewer'),
    asyncHandler(async (req, res) => {
      const wsId = currentWorkspaceId(req);
      const id = String(req.params.id);
      const session = await req.services.db
        .select()
        .from(sessions)
        .where(and(eq(sessions.workspaceId, wsId), eq(sessions.id, id)))
        .limit(1);
      if (!session[0]) throw notFound('not_found', 'Conversation not found');

      const items = await req.services.db
        .select()
        .from(messages)
        .where(eq(messages.sessionId, id))
        .orderBy(messages.seq);
      const rounds = await req.services.db
        .select()
        .from(traces)
        .where(eq(traces.sessionId, id))
        .orderBy(traces.turnNo, traces.roundNo);
      const runs = await req.services.db
        .select()
        .from(toolRuns)
        .where(eq(toolRuns.sessionId, id));

      res.json({ ok: true, session: session[0], items, rounds, toolRuns: runs });
    }),
  );

  r.get(
    '/leads',
    requireAuth,
    requireWorkspace,
    requireRole('viewer'),
    asyncHandler(async (req, res) => {
      const list = await req.services.leads.list(currentWorkspaceId(req));
      res.json({ ok: true, leads: list });
    }),
  );

  r.patch(
    '/leads/:id',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('editor'),
    asyncHandler(async (req, res) => {
      const parsed = z
        .object({ status: z.enum(['new', 'contacted', 'closed']) })
        .safeParse(req.body);
      if (!parsed.success) throw badRequest('invalid_body', 'status is required');
      const wsId = currentWorkspaceId(req);
      const { leads } = await import('../../../db/schema.js');
      await req.services.db
        .update(leads)
        .set({ status: parsed.data.status })
        .where(and(eq(leads.workspaceId, wsId), eq(leads.id, String(req.params.id))));
      res.json({ ok: true });
    }),
  );

  r.get(
    '/reports/summary',
    requireAuth,
    requireWorkspace,
    requireRole('viewer'),
    asyncHandler(async (req, res) => {
      const reports = new ReportsService(req.services.db);
      const from = req.query.from ? new Date(String(req.query.from)) : undefined;
      const to = req.query.to ? new Date(String(req.query.to)) : undefined;
      res.json({ ok: true, summary: await reports.summary(currentWorkspaceId(req), { from, to }) });
    }),
  );

  r.get(
    '/reports/unanswered',
    requireAuth,
    requireWorkspace,
    requireRole('viewer'),
    asyncHandler(async (req, res) => {
      const reports = new ReportsService(req.services.db);
      res.json({ ok: true, unanswered: await reports.unanswered(currentWorkspaceId(req)) });
    }),
  );

  // Erase a single widget visitor's data (GDPR "forget me"). Admin-only; scoped
  // to the current workspace. Deletes their sessions (messages/traces/tool runs
  // cascade) and any leads matched by session, email or IP hash.
  r.post(
    '/privacy/erase',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const parsed = EraseBody.safeParse(req.body);
      if (!parsed.success) throw badRequest('invalid_request', 'Provide a session id, email, or IP hash');
      const wsId = currentWorkspaceId(req);
      const result = await eraseVisitor(req.services.db, wsId, {
        sessionPublicId: parsed.data.session_public_id,
        email: parsed.data.email,
        ipHash: parsed.data.ip_hash,
      });
      await req.services.audit.record({
        workspaceId: wsId,
        userId: req.auth!.user.id,
        action: 'privacy.erase',
        targetType: 'visitor',
        targetId: parsed.data.session_public_id ?? parsed.data.email ?? parsed.data.ip_hash,
      });
      res.json({ ok: true, ...result });
    }),
  );

  return r;
}
