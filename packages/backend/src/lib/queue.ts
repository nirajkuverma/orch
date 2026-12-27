import { uuidv7 } from 'uuidv7';
import type { Database } from '../db/client.js';
import { jobs } from '../db/schema.js';

/**
 * Background jobs on single-process hosting. There is no Redis/BullMQ: jobs are
 * rows in the `jobs` table, enqueued here and drained by `drainJobs` (lib/jobs),
 * which a cPanel cron pings via the internal drain endpoint.
 */
export const QUEUES = {
  ingest: 'ingest',
  summary: 'summary',
  retention: 'retention',
} as const;

export interface IngestJobData {
  documentId: string;
  workspaceId: string;
  kind: 'ingest' | 'reembed' | 'delete';
}

export interface SummaryJobData {
  sessionId: string;
  workspaceId: string;
  historyWindow: number;
}

export async function enqueueIngest(db: Database, data: IngestJobData): Promise<void> {
  await db.insert(jobs).values({
    id: uuidv7(),
    queue: QUEUES.ingest,
    payloadJson: data,
    maxAttempts: 4,
  });
}

export async function enqueueSummary(db: Database, data: SummaryJobData): Promise<void> {
  // Coalesce rapid turns: one pending summary per session, via the unique
  // dedupe key. A newer turn resets an existing pending/active row to pending.
  await db
    .insert(jobs)
    .values({
      id: uuidv7(),
      queue: QUEUES.summary,
      payloadJson: data,
      maxAttempts: 2,
      dedupeKey: `summary:${data.sessionId}`,
    })
    .onDuplicateKeyUpdate({
      set: { payloadJson: data, status: 'pending', attempts: 0, runAfter: new Date() },
    });
}
