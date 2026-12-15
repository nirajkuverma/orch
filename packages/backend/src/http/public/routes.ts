import { Router } from 'express';
import { asyncHandler } from '../middleware/common.js';
import { resolveWidget, clientIp } from './middleware.js';
import { hashIp } from '../../domain/sessions/service.js';
import { runTurn, type TurnDeps } from '../../domain/orchestration/loop.js';
import { SessionBusyError } from '../../lib/locks.js';
import { checkRateLimit } from '../../lib/ratelimit.js';
import type { Settings } from '../../domain/settings/schema.js';
import type { Request } from 'express';

const MESSAGE_BYTE_CAP = 32 * 1024;

/** The visitor-facing subset of settings (spec §12.1). Never limits/secrets. */
function publicConfig(s: Settings): Record<string, unknown> {
  return {
    enabled: s.enabled,
    launcher_enabled: s.launcher_enabled,
    launcher_position: s.launcher_position,
    launcher_offset_x: s.launcher_offset_x,
    launcher_offset_y: s.launcher_offset_y,
    launcher_icon_url: s.launcher_icon_url,
    panel_width: s.panel_width,
    panel_height: s.panel_height,
    title: s.title,
    greeting: s.greeting,
    placeholder: s.placeholder,
    quick_replies: s.quick_replies,
    off_message: s.off_message,
    primary_color: s.primary_color,
    accent_color: s.accent_color,
    surface_color: s.surface_color,
    text_color: s.text_color,
    radius: s.radius,
    font_family: s.font_family,
    theme: s.theme,
    show_branding: s.show_branding,
    show_tool_status: s.show_tool_status,
    show_sources: s.show_sources,
    custom_css: s.custom_css,
    consent_enabled: s.consent_enabled,
    consent_text: s.consent_text,
    consent_text_version: s.consent_text_version,
    max_message_length: s.max_message_length,
  };
}

function visitorToken(req: Request): string | undefined {
  const h = req.headers['x-orc-visitor-token'];
  return typeof h === 'string' && h ? h : undefined;
}

/** The public widget API (spec §12), mounted at /v1/widget. */
export function publicRouter(): Router {
  const r = Router();
  r.use(resolveWidget());

  // GET /config — cacheable widget configuration.
  r.get(
    '/config',
    asyncHandler(async (req, res) => {
      const s = await req.services.settings.get(req.widget!.workspaceId);
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.json({ ok: true, config: publicConfig(s) });
    }),
  );

  // POST /sessions — lazily create a session, return the one-time token.
  r.post(
    '/sessions',
    asyncHandler(async (req, res) => {
      const wsId = req.widget!.workspaceId;
      const s = await req.services.settings.get(wsId);
      if (!s.enabled) {
        res.json({ ok: false, error: 'disabled', message: s.off_message });
        return;
      }
      const body = (req.body ?? {}) as { page_url?: string; locale?: string };
      let ipHash: string | null = null;
      if (s.store_ip_hash) {
        const ip = clientIp(req);
        const ws = await req.services.workspaces.get(wsId);
        if (ip && ws?.ipSalt) ipHash = hashIp(ip, ws.ipSalt);
      }
      const created = await req.services.sessions.create(wsId, {
        ipHash,
        userAgent: s.store_user_agent ? String(req.headers['user-agent'] ?? '') : undefined,
        origin: req.widget!.origin,
        pageUrl: body.page_url,
        locale: body.locale,
      });
      res.json({ ok: true, session_id: created.publicId, visitor_token: created.token });
    }),
  );

  // POST /sessions/:id/messages — send a visitor message, run one turn.
  r.post(
    '/sessions/:id/messages',
    asyncHandler(async (req, res) => {
      const wsId = req.widget!.workspaceId;
      const publicId = String(req.params.id);
      const session = await req.services.sessions.getByPublicId(wsId, publicId);
      const token = visitorToken(req);
      if (!session || !token || !req.services.sessions.verifyToken(session.tokenHash, token)) {
        res.status(401).json({ ok: false, error: 'invalid_session' });
        return;
      }

      const body = (req.body ?? {}) as { message?: string; _hp?: string; page_url?: string };
      // Honeypot (spec §10.1): a filled hidden field marks a bot. Fail quietly.
      if (body._hp) {
        res.json({ ok: false, error: 'rejected' });
        return;
      }

      const s = await req.services.settings.get(wsId);
      const message = typeof body.message === 'string' ? body.message : '';
      if (!message.trim()) {
        res.json({ ok: false, error: 'empty_message' });
        return;
      }
      if (
        Buffer.byteLength(message, 'utf8') > MESSAGE_BYTE_CAP ||
        message.length > s.max_message_length
      ) {
        res.json({ ok: false, error: 'message_too_long' });
        return;
      }
      // Time check: a human does not send within the first N seconds (§10.1).
      if (
        session.turnCount === 0 &&
        Date.now() - session.createdAt.getTime() < s.min_first_message_seconds * 1000
      ) {
        res.json({ ok: false, error: 'too_fast' });
        return;
      }

      // Rate limits (spec §10.2): per session and per IP sliding windows.
      const sess = await checkRateLimit(
        `sess:${session.id}`,
        s.rate_session_messages,
        s.rate_session_window_s,
      );
      if (!sess.allowed) {
        res.setHeader('Retry-After', String(sess.resetSeconds));
        res.status(429).json({ ok: false, error: 'rate_limited', retry_after: sess.resetSeconds });
        return;
      }
      if (session.ipHash) {
        const ipr = await checkRateLimit(
          `ip:${wsId}:${session.ipHash}`,
          s.rate_ip_messages,
          s.rate_ip_window_s,
        );
        if (!ipr.allowed) {
          res.setHeader('Retry-After', String(ipr.resetSeconds));
          res.status(429).json({ ok: false, error: 'rate_limited', retry_after: ipr.resetSeconds });
          return;
        }
      }

      const deps: TurnDeps = {
        db: req.services.db,
        provider: req.services.provider,
        settings: req.services.settings,
      };
      try {
        const out = await runTurn(deps, {
          workspaceId: wsId,
          sessionId: session.id,
          text: message,
          pageUrl: body.page_url ?? session.pageUrl ?? undefined,
          locale: session.locale ?? undefined,
        });
        res
          .status(out.status ?? 200)
          .json({ ok: out.ok, reply: out.reply, code: out.code ?? null });
      } catch (e) {
        if (e instanceof SessionBusyError) {
          res.status(409).json({ ok: false, error: 'session_busy' });
          return;
        }
        throw e;
      }
    }),
  );

  // GET /sessions/:id/messages — transcript (visitor-safe items only).
  r.get(
    '/sessions/:id/messages',
    asyncHandler(async (req, res) => {
      const wsId = req.widget!.workspaceId;
      const session = await req.services.sessions.getByPublicId(wsId, String(req.params.id));
      const token = visitorToken(req);
      if (!session || !token || !req.services.sessions.verifyToken(session.tokenHash, token)) {
        res.status(401).json({ ok: false, error: 'invalid_session' });
        return;
      }
      const items = await req.services.sessions.listItems(session.id);
      const visible = items
        .filter((i) => i.itemType === 'message' && (i.role === 'user' || i.role === 'assistant'))
        .map((i) => ({ role: i.role, content: i.content, at: i.createdAt }));
      res.json({ ok: true, messages: visible, status: session.status });
    }),
  );

  // DELETE /sessions/:id — forget-me.
  r.delete(
    '/sessions/:id',
    asyncHandler(async (req, res) => {
      const wsId = req.widget!.workspaceId;
      const session = await req.services.sessions.getByPublicId(wsId, String(req.params.id));
      const token = visitorToken(req);
      if (!session || !token || !req.services.sessions.verifyToken(session.tokenHash, token)) {
        res.status(401).json({ ok: false, error: 'invalid_session' });
        return;
      }
      await req.services.sessions.forget(wsId, String(req.params.id));
      res.json({ ok: true });
    }),
  );

  return r;
}
