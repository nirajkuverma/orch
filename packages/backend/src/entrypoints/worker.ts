import { logger } from '../lib/logging.js';

/**
 * Background worker process. Ingestion, summary, retention and webhook workers
 * are registered here in later milestones (M3/M7/M8).
 */
async function main(): Promise<void> {
  logger.info('worker started (no queues registered yet)');
}

main().catch((err) => {
  logger.error({ err }, 'worker failed');
  process.exit(1);
});
