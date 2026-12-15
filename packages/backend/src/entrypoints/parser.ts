import { logger } from '../lib/logging.js';

/**
 * Isolated parser process (spec §16.3): no network except DB + storage.
 * Document parsing jobs are registered here in M3.
 */
async function main(): Promise<void> {
  logger.info('parser started (no jobs registered yet)');
}

main().catch((err) => {
  logger.error({ err }, 'parser failed');
  process.exit(1);
});
