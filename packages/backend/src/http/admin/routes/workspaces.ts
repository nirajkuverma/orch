import { Router } from 'express';
import { z } from 'zod';
import { badRequest, conflict, forbidden, notFound } from '@orch/shared';
import type { Role } from '@orch/shared';
import { asyncHandler } from '../../middleware/common.js';
import { requireAuth, requireCsrf, requireWorkspace, requireRole } from '../middleware.js';
import { logger } from '../../../lib/logging.js';

const CreateBody = z.object({
  name: z.string().min(1).max(190),
  slug: z
    .string()
    .min(1)
    .max(80)
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'slug must be kebab-case'),
  timezone: z.string().optional(),
});

const AddMemberBody = z.object({
  email: z.string().email(),
  role: z.enum(['owner', 'admin', 'editor', 'viewer']),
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

  // ── Client (workspace) deletion ───────────────────────────────────────────
  // Owner-only. Wipes the workspace and everything it owns (knowledge, chats,
  // leads, keys, provider, settings) plus its files on disk.
  r.delete(
    '/workspaces/:wsId',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('owner'),
    asyncHandler(async (req, res) => {
      const wsId = String(req.params.wsId);
      await req.services.workspaces.delete(wsId);
      logger.warn(
        { workspaceId: wsId, userId: req.auth!.user.id },
        'workspace deleted (all data purged)',
      );
      res.json({ ok: true });
    }),
  );

  // ── Member management ─────────────────────────────────────────────────────
  r.get(
    '/workspaces/:wsId/members',
    requireAuth,
    requireWorkspace,
    requireRole('viewer'),
    asyncHandler(async (req, res) => {
      const members = await req.services.workspaces.listMembers(String(req.params.wsId));
      res.json({ ok: true, members });
    }),
  );

  r.post(
    '/workspaces/:wsId/members',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const parsed = AddMemberBody.safeParse(req.body);
      if (!parsed.success) throw badRequest('invalid_request', 'Invalid member');
      const wsId = String(req.params.wsId);
      const result = await req.services.workspaces.addMemberByEmail(
        wsId,
        parsed.data.email,
        parsed.data.role as Role,
      );
      if (!result.added) throw notFound('user_not_found', 'No account with that email exists');
      await req.services.audit.record({
        workspaceId: wsId,
        userId: req.auth!.user.id,
        action: 'member.add',
        targetType: 'user',
        targetId: parsed.data.email,
      });
      res.status(201).json({ ok: true });
    }),
  );

  r.delete(
    '/workspaces/:wsId/members/:userId',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const wsId = String(req.params.wsId);
      const userId = String(req.params.userId);
      try {
        await req.services.workspaces.removeMember(wsId, userId);
      } catch (e) {
        if ((e as Error).message === 'last_owner') {
          throw conflict('last_owner', 'Cannot remove the only owner of a workspace');
        }
        throw e;
      }
      await req.services.audit.record({
        workspaceId: wsId,
        userId: req.auth!.user.id,
        action: 'member.remove',
        targetType: 'user',
        targetId: userId,
      });
      res.json({ ok: true });
    }),
  );

  // ── Login-account deletion ────────────────────────────────────────────────
  // Delete a user entirely. The caller must be an owner of every workspace the
  // target belongs to (so one tenant cannot delete another's users), may not
  // delete themselves here, and the target may not be the sole owner of any
  // workspace (delete those workspaces first). Pass ?purge_audit=true to also
  // erase the audit-log entries recording what the user did.
  r.delete(
    '/users/:userId',
    requireAuth,
    requireCsrf,
    asyncHandler(async (req, res) => {
      const callerId = req.auth!.user.id;
      const targetId = String(req.params.userId);
      if (targetId === callerId) {
        throw badRequest('cannot_delete_self', 'You cannot delete your own account here');
      }
      const targetWorkspaces = await req.services.workspaces.memberWorkspaceIds(targetId);
      if (targetWorkspaces.length === 0) throw notFound('user_not_found', 'No such user');
      const callerOwned = new Set(await req.services.workspaces.ownedWorkspaceIds(callerId));
      const outside = targetWorkspaces.filter((w) => !callerOwned.has(w));
      if (outside.length > 0) {
        throw forbidden(
          'not_authorized',
          'You can only delete users who belong solely to workspaces you own',
        );
      }
      const sole = await req.services.workspaces.soleOwnerWorkspaceIds(targetId);
      if (sole.length > 0) {
        throw conflict(
          'sole_owner',
          'This user is the only owner of one or more workspaces; delete those clients first',
        );
      }
      const purgeAudit = String(req.query.purge_audit) === 'true';
      await req.services.users.deleteUser(targetId, { purgeAudit });
      logger.warn({ targetId, by: callerId, purgeAudit }, 'login account deleted');
      res.json({ ok: true });
    }),
  );

  return r;
}
