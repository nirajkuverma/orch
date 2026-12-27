import {
  eq,
  getTableColumns,
  type InferInsertModel,
  type InferSelectModel,
} from 'drizzle-orm';
import { MySqlTable, type MySqlColumn } from 'drizzle-orm/mysql-core';
import { uuidv7 } from 'uuidv7';
import type { Database } from './client.js';

/**
 * Insert one row and read it back — MySQL has no `RETURNING`. The table must
 * have a uuid `id` primary key; we generate the id up front (unless supplied)
 * so we can select the stored row afterwards.
 */
export async function insertReturning<T extends MySqlTable>(
  db: Database,
  table: T,
  values: InferInsertModel<T>,
): Promise<InferSelectModel<T>> {
  const id = ((values as Record<string, unknown>).id as string | undefined) ?? uuidv7();
  await db.insert(table).values({ ...values, id } as InferInsertModel<T>);
  return selectById(db, table, id);
}

/** Read a single row back by its uuid `id` (e.g. after an UPDATE). */
export async function selectById<T extends MySqlTable>(
  db: Database,
  table: T,
  id: string,
): Promise<InferSelectModel<T>> {
  const cols = getTableColumns(table) as Record<string, MySqlColumn>;
  const [row] = await db.select().from(table).where(eq(cols.id!, id)).limit(1);
  return row as InferSelectModel<T>;
}
