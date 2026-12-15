import { startIngestWorker } from '../worker/ingest.js';
import { logger } from '../lib/logging.js';

/**
 * Background worker process. Registers BullMQ workers. Summary, retention and
 * webhook workers are added in M7/M8.
 */
async function main(): Promise<void> {
  startIngestWorker();
  logger.info('worker started: ingest');
}

main().catch((err) => {
  logger.error({ err }, 'worker failed');
  process.exit(1);
});
