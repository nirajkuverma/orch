import { loadEnv } from '../config/env.js';
import { runMigrations } from '../db/migrate-lib.js';
import { logger } from '../lib/logging.js';

async function main(): Promise<void> {
  const env = loadEnv();
  logger.info('running migrations');
  await runMigrations(env.DATABASE_URL);
  logger.info('migrations complete');
}

main().catch((err) => {
  logger.error({ err }, 'migration failed');
  process.exit(1);
});
