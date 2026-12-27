import type { Request, Response, NextFunction, RequestHandler } from 'express';
import { eq } from 'drizzle-orm';
import ipaddr from 'ipaddr.js';
import { widgetKeys } from '../../db/schema.js';
import { loadEnv } from '../../config/env.js';

/** Read the widget key from the header or the `key` query param. */
function readKey(req: Request): string | undefined {
  const header = req.headers['x-orc-key'];
  if (typeof header === 'string' && header) return header;
  const q = req.query.key;
  return typeof q === 'string' && q ? q : undefined;
}

/**
 * Resolve the widget key, enforce the Origin allowlist and set CORS headers
 * that echo only the allowed Origin — never `*` (spec §12.5). Attaches
 * req.widget for downstream handlers. Answers OPTIONS preflight here.
 */
export function resolveWidget(): RequestHandler {
  return async (req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;

    // A CORS preflight (OPTIONS) is unauthenticated by design: browsers never
    // attach the x-orc-key header to it, so it must be answered BEFORE the key
    // check — otherwise cross-origin POSTs (session create, send message) are
    // blocked. Reflect the requesting Origin and return 204; the real request
    // below still enforces the key and the per-key origin allowlist.
    if (req.method === 'OPTIONS') {
      if (typeof origin === 'string' && origin) {
        res.setHeader('Access-Control-Allow-Origin', origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
        res.setHeader(
          'Access-Control-Allow-Headers',
          'content-type, x-orc-key, x-orc-visitor-token',
        );
        res.setHeader('Access-Control-Max-Age', '600');
      }
      res.status(204).end();
      return;
    }

    const publicKey = readKey(req);
    if (!publicKey) {
      res.status(401).json({ ok: false, error: 'widget_key_required' });
      return;
    }
    const rows = await req.services.db
      .select()
      .from(widgetKeys)
      .where(eq(widgetKeys.publicKey, publicKey))
      .limit(1);
    const key = rows[0];
    if (!key || !key.isActive) {
      res.status(401).json({ ok: false, error: 'invalid_widget_key' });
      return;
    }

    const allowedOrigins = (key.allowedOriginsJson as string[]) ?? [];

    // Browser requests carry an Origin; it must be allowlisted and is echoed.
    if (typeof origin === 'string' && origin) {
      if (!allowedOrigins.includes(origin)) {
        res.status(403).json({ ok: false, error: 'origin_not_allowed' });
        return;
      }
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
      res.setHeader('Access-Control-Allow-Methods', 'GET,POST,DELETE,OPTIONS');
      res.setHeader(
        'Access-Control-Allow-Headers',
        'content-type, x-orc-key, x-orc-visitor-token',
      );
      res.setHeader('Access-Control-Max-Age', '600');
    }

    req.widget = {
      workspaceId: key.workspaceId,
      keyId: key.id,
      isServerKey: key.isServerKey,
      allowedOrigins,
      origin: typeof origin === 'string' ? origin : undefined,
    };
    next();
  };
}

/** Best-effort client IP from the trusted header, falling back to the socket. */
export function clientIp(req: Request): string | null {
  const env = loadEnv();
  const header = req.headers[env.CLIENT_IP_HEADER.toLowerCase()];
  const raw =
    (Array.isArray(header) ? header[0] : header)?.split(',')[0]?.trim() ||
    req.socket.remoteAddress ||
    '';
  if (!raw) return null;
  const cleaned = raw.replace(/^::ffff:/, '');
  return ipaddr.isValid(cleaned) ? cleaned : null;
}
