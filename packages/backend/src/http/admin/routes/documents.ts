import { Router } from 'express';
import multer from 'multer';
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
import { getObject } from '../../../lib/storage.js';
import { enqueueIngest } from '../../../lib/queue.js';
import { kickBackgroundDrain } from '../../../lib/background-drain.js';
import { retrieve } from '../../../domain/knowledge/retrieve.js';

const SearchBody = z.object({
  query: z.string().min(1).max(300),
  collection_id: z.string().optional(),
});

// Upload cap is enforced again in the service against workspace settings.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 60 * 1024 * 1024 } });

const SnippetBody = z.object({
  title: z.string().min(1).max(190),
  body: z.string().min(1),
  isPublished: z.boolean().optional(),
});

export function documentRoutes(): Router {
  const r = Router();

  r.post(
    '/documents',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('editor'),
    upload.single('file'),
    asyncHandler(async (req, res) => {
      if (!req.file) throw badRequest('file_required', 'No file uploaded');
      const wsId = currentWorkspaceId(req);
      const body = req.body as Record<string, string>;
      const result = await req.services.knowledge.upload(
        wsId,
        {
          filename: req.file.originalname,
          mimeType: req.file.mimetype,
          buffer: req.file.buffer,
          title: body.title,
          collectionId: body.collection_id,
          tags: body.tags ? String(body.tags).split(',').map((t) => t.trim()) : undefined,
          sourceUrl: body.source_url,
          isPublished: body.is_published ? body.is_published === 'true' : undefined,
        },
        req.auth!.user.id,
      );
      await req.services.audit.record({
        workspaceId: wsId,
        userId: req.auth!.user.id,
        action: 'document.upload',
        targetType: 'document',
        targetId: result.documentId,
      });
      if (!result.duplicate) kickBackgroundDrain(req.services.db);
      res.status(result.duplicate ? 200 : 202).json({ ok: true, ...result });
    }),
  );

  r.post(
    '/snippets',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('editor'),
    asyncHandler(async (req, res) => {
      const parsed = SnippetBody.safeParse(req.body);
      if (!parsed.success) throw badRequest('invalid_request', 'Invalid snippet');
      const result = await req.services.knowledge.createSnippet(
        currentWorkspaceId(req),
        parsed.data,
        req.auth!.user.id,
      );
      kickBackgroundDrain(req.services.db);
      res.status(202).json({ ok: true, ...result });
    }),
  );

  r.get(
    '/documents',
    requireAuth,
    requireWorkspace,
    requireRole('viewer'),
    asyncHandler(async (req, res) => {
      res.json({ ok: true, documents: await req.services.knowledge.list(currentWorkspaceId(req)) });
    }),
  );

  r.get(
    '/documents/:id',
    requireAuth,
    requireWorkspace,
    requireRole('viewer'),
    asyncHandler(async (req, res) => {
      const doc = await req.services.knowledge.get(currentWorkspaceId(req), String(req.params.id));
      if (!doc) throw notFound('not_found', 'Document not found');
      res.json({ ok: true, document: doc });
    }),
  );

  r.get(
    '/documents/:id/chunks',
    requireAuth,
    requireWorkspace,
    requireRole('viewer'),
    asyncHandler(async (req, res) => {
      const chunks = await req.services.knowledge.chunksOf(
        currentWorkspaceId(req),
        String(req.params.id),
      );
      res.json({ ok: true, chunks });
    }),
  );

  r.get(
    '/documents/:id/download',
    requireAuth,
    requireWorkspace,
    requireRole('viewer'),
    asyncHandler(async (req, res) => {
      const doc = await req.services.knowledge.get(currentWorkspaceId(req), String(req.params.id));
      if (!doc || doc.storageKey === 'pending') throw notFound('not_found', 'Document not found');
      // Local-disk storage has no signed URLs: stream the file directly.
      const buffer = await getObject(doc.storageKey);
      const safeName = doc.filename.replace(/["\\\r\n]/g, '_');
      res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      res.send(buffer);
    }),
  );

  r.post(
    '/documents/:id/reprocess',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('editor'),
    asyncHandler(async (req, res) => {
      const wsId = currentWorkspaceId(req);
      const doc = await req.services.knowledge.get(wsId, String(req.params.id));
      if (!doc) throw notFound('not_found', 'Document not found');
      await enqueueIngest(req.services.db, { documentId: doc.id, workspaceId: wsId, kind: 'ingest' });
      kickBackgroundDrain(req.services.db);
      res.json({ ok: true });
    }),
  );

  r.post(
    '/documents/:id/versions',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('editor'),
    upload.single('file'),
    asyncHandler(async (req, res) => {
      if (!req.file) throw badRequest('file_required', 'No file uploaded');
      await req.services.knowledge.replace(
        currentWorkspaceId(req),
        String(req.params.id),
        {
          filename: req.file.originalname,
          mimeType: req.file.mimetype,
          buffer: req.file.buffer,
        },
        req.auth!.user.id,
      );
      kickBackgroundDrain(req.services.db);
      res.status(202).json({ ok: true });
    }),
  );

  r.patch(
    '/documents/:id',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('editor'),
    asyncHandler(async (req, res) => {
      const wsId = currentWorkspaceId(req);
      const id = String(req.params.id);
      const body = req.body as { is_published?: boolean; disabled?: boolean };
      if (typeof body.is_published === 'boolean') {
        await req.services.knowledge.setPublished(wsId, id, body.is_published);
      }
      if (typeof body.disabled === 'boolean') {
        await req.services.knowledge.setDisabled(wsId, id, body.disabled);
      }
      res.json({ ok: true });
    }),
  );

  r.delete(
    '/documents/:id',
    requireAuth,
    requireCsrf,
    requireWorkspace,
    requireRole('admin'),
    asyncHandler(async (req, res) => {
      const wsId = currentWorkspaceId(req);
      await req.services.knowledge.remove(wsId, String(req.params.id));
      await req.services.audit.record({
        workspaceId: wsId,
        userId: req.auth!.user.id,
        action: 'document.delete',
        targetType: 'document',
        targetId: String(req.params.id),
      });
      res.json({ ok: true });
    }),
  );

  // Search tester (spec §6, §14.1): run keyword retrieval and return ranked
  // chunks with scores. Read-only; does not touch any session's seen_chunks.
  r.post(
    '/knowledge/search',
    requireAuth,
    requireWorkspace,
    requireRole('viewer'),
    asyncHandler(async (req, res) => {
      const wsId = currentWorkspaceId(req);
      const parsed = SearchBody.safeParse(req.body);
      if (!parsed.success) throw badRequest('invalid_body', 'query is required');
      const s = await req.services.settings.get(wsId);
      const result = await retrieve(req.services.db, {
        workspaceId: wsId,
        query: parsed.data.query,
        collectionId: parsed.data.collection_id,
        settings: {
          searchLimit: s.search_limit,
          excerptChars: s.excerpt_chars,
          minRelativeScore: s.min_relative_score,
        },
      });
      res.json({ ok: true, ...result });
    }),
  );

  return r;
}
