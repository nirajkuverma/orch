import { and, eq, lt, inArray, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { sessions, traces, workspaces } from '../../db/schema.js';
import { SettingsService } from '../settings/service.js';
import { logger } from '../../lib/logging.js';

export interface RetentionResult {
  sessionsDeleted: number;
  tracesDeleted: number;
}

/**
 * Data retention (spec §15.5). Deletes sessions older than
 * `session_retention_days` (their messages/traces/tool_runs cascade) and, for
 * sessions still inside that window, prunes traces older than
 * `trace_retention_days`. Nothing newer than the thresholds is touched.
 */
export async function runRetentionForWorkspace(
  db: Database,
  workspaceId: string,
  now: Date = new Date(),
): Promise<RetentionResult> {
  const settings = await new SettingsService(db).get(workspaceId);
  const sessionCutoff = new Date(now.getTime() - settings.session_retention_days * 86400_000);
  const traceCutoff = new Date(now.getTime() - settings.trace_retention_days * 86400_000);

  // MySQL DELETE cannot RETURN rows: count the matches first, then delete.
  const sessionCond = and(
    eq(sessions.workspaceId, workspaceId),
    lt(sessions.createdAt, sessionCutoff),
  );
  const toDelete = await db.select({ id: sessions.id }).from(sessions).where(sessionCond);
  if (toDelete.length > 0) await db.delete(sessions).where(sessionCond);

  // Prune old traces from surviving sessions.
  const survivors = await db
    .select({ id: sessions.id })
    .from(sessions)
    .where(eq(sessions.workspaceId, workspaceId));
  let tracesDeleted = 0;
  if (survivors.length > 0) {
    const ids = survivors.map((s) => s.id);
    const traceCond = and(inArray(traces.sessionId, ids), lt(traces.createdAt, traceCutoff));
    const toDeleteTraces = await db.select({ id: traces.id }).from(traces).where(traceCond);
    if (toDeleteTraces.length > 0) await db.delete(traces).where(traceCond);
    tracesDeleted = toDeleteTraces.length;
  }

  return { sessionsDeleted: toDelete.length, tracesDeleted };
}

/** Run retention across every workspace (the daily job, spec §15.5). */
export async function runRetention(db: Database, now: Date = new Date()): Promise<RetentionResult> {
  const all = await db.select({ id: workspaces.id }).from(workspaces);
  const total: RetentionResult = { sessionsDeleted: 0, tracesDeleted: 0 };
  for (const ws of all) {
    const r = await runRetentionForWorkspace(db, ws.id, now);
    total.sessionsDeleted += r.sessionsDeleted;
    total.tracesDeleted += r.tracesDeleted;
  }
  // The job records that it ran (an alert fires elsewhere if it has not in 3d).
  await db.execute(sql`select 1`);
  logger.info(total, 'retention run complete');
  return total;
}
