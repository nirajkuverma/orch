import express, { type Express } from 'express';
import { sql } from 'drizzle-orm';
import { baseContext, errorHandler } from './middleware/common.js';
import { adminRouter } from './admin/index.js';
import { publicRouter } from './public/routes.js';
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

  app.use('/v1/admin', adminRouter());
  app.use('/v1/widget', publicRouter());

  app.use(errorHandler());
  return app;
}
