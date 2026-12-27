import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { drizzle } from 'drizzle-orm/mysql2';
import { migrate } from 'drizzle-orm/mysql2/migrator';
import { sql } from 'drizzle-orm';
import mysql from 'mysql2/promise';

const __dirname = dirname(fileURLToPath(import.meta.url));

/**
 * Run Drizzle migrations against a MySQL URL, then apply the post-migration
 * SQL (FULLTEXT index for keyword retrieval). MySQL has no row-level security,
 * so tenant isolation is enforced entirely in the application layer.
 */
export async function runMigrations(
  databaseUrl: string,
  opts: { applyFulltext?: boolean } = {},
): Promise<void> {
  const conn = await mysql.createConnection({ uri: databaseUrl, multipleStatements: true });
  try {
    const db = drizzle(conn);
    const migrationsFolder = join(__dirname, '..', '..', 'drizzle');
    await migrate(db, { migrationsFolder });

    if (opts.applyFulltext !== false) {
      const ftPath = join(__dirname, 'fulltext.sql');
      try {
        const ft = await readFile(ftPath, 'utf8');
        if (ft.trim()) await db.execute(sql.raw(ft));
      } catch {
        /* post-migration SQL optional */
      }
    }
  } finally {
    await conn.end();
  }
}
