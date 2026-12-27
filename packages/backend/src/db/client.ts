import { drizzle, type MySql2Database } from 'drizzle-orm/mysql2';
import mysql from 'mysql2/promise';
import { loadEnv } from '../config/env.js';
import * as schema from './schema.js';

export type Database = MySql2Database<typeof schema>;

/** A transaction handle, as passed to the `db.transaction(tx => ...)` callback. */
export type DbTransaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/** Either the pool or a transaction — anything you can run queries against. */
export type DbExecutor = Database | DbTransaction;

let pool: mysql.Pool | null = null;
let dbInstance: Database | null = null;

export function getPool(): mysql.Pool {
  if (!pool) {
    const env = loadEnv();
    pool = mysql.createPool({
      uri: env.DATABASE_URL,
      connectionLimit: 10,
      // JSON columns come back already parsed; keep DATETIME as strings the
      // driver converts via the schema's date mode.
      supportBigNumbers: true,
      timezone: 'Z',
    });
  }
  return pool;
}

export function getDb(): Database {
  if (!dbInstance) {
    dbInstance = drizzle(getPool(), { schema, mode: 'default' });
  }
  return dbInstance;
}

export async function closeDb(): Promise<void> {
  if (pool) {
    await pool.end();
    pool = null;
    dbInstance = null;
  }
}

export { schema };
