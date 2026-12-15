import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { RedisContainer, type StartedRedisContainer } from '@testcontainers/redis';
import { GenericContainer, Wait, type StartedTestContainer } from 'testcontainers';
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

let s3C: StartedTestContainer | null = null;

/**
 * Start an adobe/s3mock container (S3-compatible) once and point the storage
 * env at it. Call from M3+ tests that need object storage.
 */
export async function getStorage(): Promise<{ bucket: string }> {
  if (s3C) return { bucket: 'orch-uploads' };
  s3C = await new GenericContainer('adobe/s3mock:latest')
    .withExposedPorts(9090)
    .withEnvironment({ initialBuckets: 'orch-uploads' })
    .withWaitStrategy(Wait.forLogMessage(/Started S3MockApplication|Jetty started/i))
    .start();
  const endpoint = `http://${s3C.getHost()}:${s3C.getMappedPort(9090)}`;
  process.env.S3_ENDPOINT = endpoint;
  process.env.S3_BUCKET = 'orch-uploads';
  process.env.S3_FORCE_PATH_STYLE = 'true';
  process.env.S3_ACCESS_KEY_ID = 'test';
  process.env.S3_SECRET_ACCESS_KEY = 'test';
  resetEnvCache();
  loadEnv();
  const { resetStorageClient, ensureBucket } = await import('../src/lib/storage.js');
  resetStorageClient();
  await ensureBucket();
  return { bucket: 'orch-uploads' };
}

export async function stopHarness(): Promise<void> {
  const { closeDb } = await import('../src/db/client.js');
  const { closeRedis } = await import('../src/lib/redis.js');
  await closeDb().catch(() => {});
  await closeRedis().catch(() => {});
  await pgC?.stop().catch(() => {});
  await redisC?.stop().catch(() => {});
  await s3C?.stop().catch(() => {});
  harness = null;
  pgC = null;
  redisC = null;
  s3C = null;
}
