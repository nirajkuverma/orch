import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import type { Express } from 'express';
import { resetEnvCache, loadEnv } from '../src/config/env.js';
import { runMigrations } from '../src/db/migrate-lib.js';

export interface Harness {
  app: Express;
  db: import('../src/db/client.js').Database;
  services: import('../src/http/services.js').Services;
  databaseUrl: string;
  redisUrl: string;
}

let pgC: StartedPostgreSqlContainer | null = null;
let redisC: StartedRedisContainer | null = null;
let harness: Harness | null = null;

/** Start containers + migrate + build the app once, memoized for the worker. */
export async function getHarness(): Promise<Harness> {
  if (harness) return harness;

  pgC = await new PostgreSqlContainer('postgres:16-alpine')
    .withDatabase('orch')
    .withUsername('orch')
    .withPassword('orch')
    .start();
  redisC = await new RedisContainer('redis:7-alpine').start();

  const databaseUrl = pgC.getConnectionUri();
  const redisUrl = redisC.getConnectionUrl();

  // Configure env BEFORE importing anything that reads it lazily.
  process.env.DATABASE_URL = databaseUrl;
  process.env.REDIS_URL = redisUrl;
  process.env.MASTER_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  process.env.AUTH_SECRET = Buffer.alloc(48, 9).toString('base64');
  process.env.NODE_ENV = 'test';
  resetEnvCache();
  loadEnv();

  await runMigrations(databaseUrl);

  const { getDb } = await import('../src/db/client.js');
  const { buildServices } = await import('../src/http/services.js');
  const { buildApp } = await import('../src/http/app.js');

  const db = getDb();
  const services = buildServices(db);
  const app = buildApp(services);

  harness = { app, db, services, databaseUrl, redisUrl };
  return harness;
}

export async function stopHarness(): Promise<void> {
  const { closeDb } = await import('../src/db/client.js');
  const { closeRedis } = await import('../src/lib/redis.js');
  await closeDb().catch(() => {});
  await closeRedis().catch(() => {});
  await pgC?.stop().catch(() => {});
  await redisC?.stop().catch(() => {});
  harness = null;
  pgC = null;
  redisC = null;
}
