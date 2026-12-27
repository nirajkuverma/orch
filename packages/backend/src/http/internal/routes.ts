import { Router, type RequestHandler } from 'express';
import { loadEnv } from '../../config/env.js';
import { asyncHandler } from '../middleware/common.js';
import { drainJobs, runDailyMaintenance } from '../../lib/jobs.js';

/**
 * Internal job endpoints for single-process hosting. A cPanel cron pings these
 * (there is no long-running worker): `drain` every minute, `maintenance` daily.
 * Both require the shared JOB_DRAIN_TOKEN; if none is configured the endpoints
 * are disabled (503) so they are never left open by accident.
 */
const requireJobToken: RequestHandler = (req, res, next) => {
  const expected = loadEnv().JOB_DRAIN_TOKEN;
  if (!expected) {
    res.status(503).json({ ok: false, error: 'jobs_disabled' });
    return;
  }
  const got = req.headers['x-job-token'];
  if (typeof got !== 'string' || got !== expected) {
    res.status(401).json({ ok: false, error: 'invalid_job_token' });
    return;
  }
  next();
};

export function internalRouter(): Router {
  const r = Router();

  r.post(
    '/jobs/drain',
    requireJobToken,
    asyncHandler(async (req, res) => {
      const max = Number(req.query.max) || 50;
      const result = await drainJobs(req.services.db, { max });
      res.json({ ok: true, ...result });
    }),
  );

  r.post(
    '/jobs/maintenance',
    requireJobToken,
    asyncHandler(async (req, res) => {
      await runDailyMaintenance(req.services.db);
      res.json({ ok: true });
    }),
  );

  return r;
}
