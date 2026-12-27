import type { Database } from '../db/client.js';
import { drainJobs } from './jobs.js';
import { logger } from './logging.js';

/**
 * Best-effort in-process job draining. There is no long-running worker (the
 * cPanel model drains via a cron hitting /internal/jobs/drain), but on a host
 * where the API process stays alive we also drain opportunistically right after
 * a document is uploaded, so knowledge becomes searchable within seconds without
 * waiting for the next cron tick. The cron remains the backstop for retries and
 * for hosts that recycle the process between requests.
 *
 * Fire-and-forget and coalesced: concurrent kicks collapse into a single drain
 * loop that repeats once more if it was kicked again while running.
 */
let running = false;
let pending = false;

export function kickBackgroundDrain(db: Database): void {
  pending = true;
  if (running) return;
  running = true;
  void (async () => {
    try {
      while (pending) {
        pending = false;
        await drainJobs(db);
      }
    } catch (err) {
      logger.error({ err }, 'background drain failed');
    } finally {
      running = false;
    }
  })();
}
