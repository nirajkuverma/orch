import { getDb, closeDb } from '../db/client.js';
import { drainJobs, runDailyMaintenance } from '../lib/jobs.js';
import { logger } from '../lib/logging.js';

/**
 * One-shot job drain for cron. `node drain.js` processes due jobs and exits;
 * `node drain.js maintenance` also runs the daily retention/session purge.
 * Use this when cron can run a Node command; otherwise cron can POST the
 * /internal/jobs/* endpoints instead.
 */
async function main(): Promise<void> {
  const db = getDb();
  const result = await drainJobs(db);
  if (process.argv.includes('maintenance')) await runDailyMaintenance(db);
  logger.info(result, 'drain complete');
  await closeDb();
}

main().catch((err) => {
  logger.error({ err }, 'drain failed');
  process.exit(1);
});
