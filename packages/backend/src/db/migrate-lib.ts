import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { drizzle } from 'drizzle-orm/postgres-js';
import { migrate } from 'drizzle-orm/postgres-js/migrator';
import { sql } from 'drizzle-orm';
import postgres from 'postgres';

const __dirname = dirname(fileURLToPath(import.meta.url));

/** Run Drizzle migrations and apply RLS policies against a given DB URL. */
export async function runMigrations(
  databaseUrl: string,
  opts: { applyRls?: boolean } = {},
): Promise<void> {
  const client = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  try {
    const db = drizzle(client);
    const migrationsFolder = join(__dirname, '..', '..', 'drizzle');
    await migrate(db, { migrationsFolder });

    if (opts.applyRls !== false) {
      const rlsPath = join(__dirname, 'rls.sql');
      try {
        const rls = await readFile(rlsPath, 'utf8');
        if (rls.trim()) await db.execute(sql.raw(rls));
      } catch {
        /* RLS optional */
      }
    }
  } finally {
    await client.end();
  }
}
