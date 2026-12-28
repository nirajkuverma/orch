import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import express, { type Express } from 'express';
import { sql } from 'drizzle-orm';
import { baseContext, errorHandler } from './middleware/common.js';
import { adminRouter } from './admin/index.js';
import { publicRouter } from './public/routes.js';
import { internalRouter } from './internal/routes.js';
import type { Services } from './services.js';

/**
 * Build the Express app. The admin API lives under /v1/admin.
 * The public widget API (/v1/widget) is added in M5.
 */
export function buildApp(services: Services): Express {
  const app = express();
  app.disable('x-powered-by');

  // JSON body cap (spec §10.1: ≤ 32 KB for widget; admin a bit larger).
  app.use(express.json({ limit: '256kb' }));

  app.use(baseContext(services));

  app.get('/healthz', (_req, res) => res.json({ ok: true }));
  app.get('/readyz', async (_req, res) => {
    try {
      await services.db.execute(sql`select 1`);
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false, error: 'db_unreachable' });
    }
  });

  // Serve the built embeddable widget bundle at the path the install snippet
  // and CDN_BASE_URL advertise (<base>/widget/v1/orc-chat.js). On a single-host
  // deploy the API origin is the CDN origin, so this makes the snippet work with
  // no separate static host. Resolves to packages/widget/dist in dev and build.
  const widgetDist = fileURLToPath(new URL('../../../widget/dist', import.meta.url));
  app.use(
    '/widget/v1',
    express.static(widgetDist, {
      // no-cache = always revalidate (cheap 304 via ETag), so a rebuilt bundle
      // is never served stale. Flip to a long max-age with hashed filenames for
      // production if you want far-future caching.
      setHeaders: (res) => res.setHeader('Cache-Control', 'no-cache'),
    }),
  );

  app.use('/v1/admin', adminRouter());
  app.use('/v1/widget', publicRouter());
  app.use('/internal', internalRouter());

  // Serve the built admin SPA from the same origin as the API. The SPA calls
  // the API with relative paths (/v1/admin/...) and relies on the same-origin
  // session cookie, so it must share this origin — a separate host would not
  // send the SameSite=Lax cookie. Resolves to packages/admin/dist in dev+build.
  // Registered after the API routers so those paths are never shadowed; the
  // fallback returns index.html for client-side routes but leaves API 404s
  // (and the /widget, /healthz, /readyz paths) as JSON.
  // A sample "customer website" that embeds the widget, for live testing.
  // Served before the admin SPA fallback so /demo is not swallowed by it.
  // The widget key rides in ?key=; see packages/backend/public/demo.html.
  const demoPath = fileURLToPath(new URL('../../public/demo.html', import.meta.url));
  app.get('/demo', (_req, res) => res.sendFile(demoPath));

  const adminDist = fileURLToPath(new URL('../../../admin/dist', import.meta.url));
  app.use(express.static(adminDist));
  app.get(/^\/(?!v1\/|internal\/|widget\/|healthz\b|readyz\b).*/, (_req, res, next) => {
    res.sendFile(join(adminDist, 'index.html'), (err) => {
      if (err) next();
    });
  });

  app.use(errorHandler());
  return app;
}
