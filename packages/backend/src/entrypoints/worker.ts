import { startIngestWorker } from '../worker/ingest.js';
import { startRetentionWorker } from '../worker/retention.js';
import { startSummaryWorker } from '../worker/summary.js';
import { logger } from '../lib/logging.js';

/**
 * Background worker process. Registers BullMQ workers: ingestion, conversation
 * summaries, and the daily retention job.
 */
async function main(): Promise<void> {
  startIngestWorker();
  startSummaryWorker();
  await startRetentionWorker();
  logger.info('worker started: ingest, summary, retention');
}

main().catch((err) => {
  logger.error({ err }, 'worker failed');
  process.exit(1);
});
