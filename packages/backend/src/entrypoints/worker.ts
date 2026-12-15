import { startIngestWorker } from '../worker/ingest.js';
import { startRetentionWorker } from '../worker/retention.js';
import { logger } from '../lib/logging.js';

/**
 * Background worker process. Registers BullMQ workers: ingestion and the daily
 * retention job. The summary worker is added in M8.
 */
async function main(): Promise<void> {
  startIngestWorker();
  await startRetentionWorker();
  logger.info('worker started: ingest, retention');
}

main().catch((err) => {
  logger.error({ err }, 'worker failed');
  process.exit(1);
});
