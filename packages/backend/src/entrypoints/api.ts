import '../http/types.js';
import { loadEnv } from '../config/env.js';
import { getDb } from '../db/client.js';
import { buildServices } from '../http/services.js';
import { buildApp } from '../http/app.js';
import { logger } from '../lib/logging.js';

async function main(): Promise<void> {
  const env = loadEnv();
  const services = buildServices(getDb());
  const app = buildApp(services);
  app.listen(env.API_PORT, () => {
    logger.info({ port: env.API_PORT }, 'api listening');
  });
}

main().catch((err) => {
  logger.error({ err }, 'api failed to start');
  process.exit(1);
});
