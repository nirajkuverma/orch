import { randomBytes } from 'node:crypto';
import { and, asc, eq, lt, lte } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { jobs } from '../db/schema.js';
import { QUEUES, type IngestJobData, type SummaryJobData } from './queue.js';
import { ingestDocument } from '../domain/knowledge/ingest.js';
import { summarizeSession } from '../domain/orchestration/summary.js';
import { UtilityAI } from '../domain/utility-ai/client.js';
import { runRetention } from '../domain/retention/service.js';
import { purgeExpiredSessions } from '../domain/auth/sessions.js';
import { emitEventDetached } from './events.js';
import { logger } from './logging.js';

type Job = typeof jobs.$inferSelect;

const STALE_ACTIVE_MS = 10 * 60 * 1000;
const PERMANENT_INGEST_ERROR = /parse_failed|unsupported_type|encrypted|no_text/;

function affectedRows(res: unknown): number {
  return (res as [{ affectedRows?: number }, unknown])[0]?.affectedRows ?? 0;
}

/** Return stuck 'active' jobs (holder crashed mid-run) to the pending pool. */
async function recoverStale(db: Database, now: Date): Promise<void> {
  await db
    .update(jobs)
    .set({ status: 'pending', lockedAt: null, lockedBy: null })
    .where(and(eq(jobs.status, 'active'), lt(jobs.lockedAt, new Date(now.getTime() - STALE_ACTIVE_MS))));
}

/** Atomically claim the next due pending job, or null if none is free. */
async function claimNext(db: Database, now: Date): Promise<Job | null> {
  const [cand] = await db
    .select()
    .from(jobs)
    .where(and(eq(jobs.status, 'pending'), lte(jobs.runAfter, now)))
    .orderBy(asc(jobs.createdAt))
    .limit(1);
  if (!cand) return null;
  const lockedBy = `${process.pid}-${randomBytes(4).toString('hex')}`;
  const res = await db
    .update(jobs)
    .set({ status: 'active', lockedAt: now, lockedBy, updatedAt: now })
    .where(and(eq(jobs.id, cand.id), eq(jobs.status, 'pending')));
  if (affectedRows(res) === 0) return null; // lost the race; caller retries
  return { ...cand, status: 'active', lockedBy };
}

async function handleIngest(db: Database, data: IngestJobData): Promise<void> {
  if (data.kind === 'delete') return; // handled by the admin delete path
  const result = await ingestDocument(db, data.documentId, { maxDocumentChars: 2_000_000 });
  if (result.status === 'failed') {
    if (result.error && PERMANENT_INGEST_ERROR.test(result.error)) {
      logger.warn({ documentId: data.documentId, error: result.error }, 'ingest permanent failure');
      emitEventDetached(db, data.workspaceId, 'document.failed', {
        documentId: data.documentId,
        error: result.error,
      });
      return; // permanent: do not retry
    }
    throw new Error(result.error ?? 'ingest_failed'); // transient: retry
  }
  emitEventDetached(db, data.workspaceId, 'document.ready', {
    documentId: data.documentId,
    chunks: result.chunkCount,
  });
  logger.info({ documentId: data.documentId, chunks: result.chunkCount }, 'ingest done');
}

async function handleSummary(db: Database, data: SummaryJobData): Promise<void> {
  const utility = await new UtilityAI(db).forWorkspace(data.workspaceId);
  const summary = await summarizeSession(db, utility, data.sessionId, data.historyWindow);
  logger.info({ sessionId: data.sessionId, summarised: Boolean(summary) }, 'summary job done');
}

async function dispatch(db: Database, job: Job): Promise<void> {
  if (job.queue === QUEUES.ingest) await handleIngest(db, job.payloadJson as IngestJobData);
  else if (job.queue === QUEUES.summary) await handleSummary(db, job.payloadJson as SummaryJobData);
  else if (job.queue === QUEUES.retention) await runRetention(db);
  else throw new Error(`unknown_queue:${job.queue}`);
}

export interface DrainResult {
  processed: number;
  failed: number;
}

/**
 * Process up to `max` due jobs, one at a time. Safe to call concurrently (the
 * claim is atomic) and safe to call from a cron ping. Returns counts.
 */
export async function drainJobs(
  db: Database,
  opts: { max?: number; now?: Date } = {},
): Promise<DrainResult> {
  const max = opts.max ?? 50;
  const now = opts.now ?? new Date();
  await recoverStale(db, now);

  let processed = 0;
  let failed = 0;
  for (let i = 0; i < max; i++) {
    const job = await claimNext(db, new Date());
    if (!job) break;
    try {
      await dispatch(db, job);
      // Only clear it if it is still the row we claimed (a newer coalesced
      // enqueue may have reset it to pending — then leave it to run again).
      await db.delete(jobs).where(and(eq(jobs.id, job.id), eq(jobs.status, 'active')));
      processed++;
    } catch (err) {
      failed++;
      const message = (err as Error).message?.slice(0, 2000) ?? 'error';
      const attempts = job.attempts + 1;
      if (attempts >= job.maxAttempts) {
        await db
          .update(jobs)
          .set({ status: 'failed', attempts, lastError: message, updatedAt: new Date() })
          .where(and(eq(jobs.id, job.id), eq(jobs.status, 'active')));
        logger.error({ jobId: job.id, queue: job.queue, message }, 'job failed permanently');
      } else {
        const backoffMs = job.queue === QUEUES.summary ? 5_000 : 30_000 * attempts;
        await db
          .update(jobs)
          .set({
            status: 'pending',
            attempts,
            runAfter: new Date(Date.now() + backoffMs),
            lastError: message,
            lockedAt: null,
            lockedBy: null,
            updatedAt: new Date(),
          })
          .where(and(eq(jobs.id, job.id), eq(jobs.status, 'active')));
        logger.warn({ jobId: job.id, queue: job.queue, attempts, message }, 'job retry scheduled');
      }
    }
  }
  return { processed, failed };
}

/**
 * The daily maintenance pass (retention + expired-session purge), run directly
 * rather than queued so a cron can trigger it on a fixed schedule.
 */
export async function runDailyMaintenance(db: Database, now: Date = new Date()): Promise<void> {
  await purgeExpiredSessions(db, now);
  const result = await runRetention(db, now);
  logger.info(result, 'daily maintenance complete');
}
