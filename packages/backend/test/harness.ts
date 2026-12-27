import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MySqlContainer, type StartedMySqlContainer } from '@testcontainers/mysql';
import type { Express } from 'express';
import { resetEnvCache, loadEnv } from '../src/config/env.js';
import { runMigrations } from '../src/db/migrate-lib.js';

export interface Harness {
  app: Express;
  db: import('../src/db/client.js').Database;
  services: import('../src/http/services.js').Services;
  databaseUrl: string;
}

let mysqlC: StartedMySqlContainer | null = null;
let harness: Harness | null = null;

/** Start the MySQL container + migrate + build the app once, memoized. */
export async function getHarness(): Promise<Harness> {
  if (harness) return harness;

  mysqlC = await new MySqlContainer('mysql:8.0')
    .withDatabase('orch')
    .withUsername('orch')
    .withUserPassword('orch')
    // Test-only durability relaxations: skip per-commit fsync and binary log so
    // the many small writes in the suite are not bottlenecked on disk syncs.
    .withCommand(['--innodb-flush-log-at-trx-commit=0', '--sync-binlog=0', '--skip-log-bin'])
    .start();

  const databaseUrl = mysqlC.getConnectionUri();

  // Configure env BEFORE importing anything that reads it lazily.
  process.env.DATABASE_URL = databaseUrl;
  process.env.JOB_DRAIN_TOKEN = 'test-drain-token';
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

  harness = { app, db, services, databaseUrl };
  return harness;
}

let storageDir: string | null = null;

/**
 * Point object storage at a fresh local temp directory once. Replaces the old
 * s3mock container (storage is now local disk).
 */
export async function getStorage(): Promise<{ bucket: string }> {
  if (storageDir) return { bucket: storageDir };
  storageDir = await mkdtemp(join(tmpdir(), 'orch-storage-'));
  process.env.STORAGE_DIR = storageDir;
  resetEnvCache();
  loadEnv();
  const { resetStorageClient, ensureBucket } = await import('../src/lib/storage.js');
  resetStorageClient();
  await ensureBucket();
  return { bucket: storageDir };
}

export async function stopHarness(): Promise<void> {
  const { closeDb } = await import('../src/db/client.js');
  await closeDb().catch(() => {});
  await mysqlC?.stop().catch(() => {});
  if (storageDir) await rm(storageDir, { recursive: true, force: true }).catch(() => {});
  harness = null;
  mysqlC = null;
  storageDir = null;
}
