import { drizzle } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { loadEnv } from '../config/env.js';
import * as schema from './schema.js';

export type Database = ReturnType<typeof drizzle<typeof schema>>;

/** A transaction handle, as passed to the `db.transaction(tx => ...)` callback. */
export type DbTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Either the pool or a transaction — anything you can run queries against. */
export type DbExecutor = Database | DbTransaction;

let sqlClient: ReturnType<typeof postgres> | null = null;
let dbInstance: Database | null = null;

export function getSql(): ReturnType<typeof postgres> {
  if (!sqlClient) {
    const env = loadEnv();
    sqlClient = postgres(env.DATABASE_URL, {
      max: 10,
      prepare: false,
      onnotice: () => {},
    });
  }
  return sqlClient;
}

export function getDb(): Database {
  if (!dbInstance) {
    dbInstance = drizzle(getSql(), { schema });
  }
  return dbInstance;
}

export async function closeDb(): Promise<void> {
  if (sqlClient) {
    await sqlClient.end({ timeout: 5 });
    sqlClient = null;
    dbInstance = null;
  }
}

export { schema };
