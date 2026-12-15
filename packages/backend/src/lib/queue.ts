import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { loadEnv } from '../config/env.js';

/** BullMQ needs a connection with maxRetriesPerRequest: null. */
function connection(): Redis {
  return new Redis(loadEnv().REDIS_URL, { maxRetriesPerRequest: null });
}

export const QUEUES = {
  ingest: 'ingest',
  summary: 'summary',
  retention: 'retention',
  webhooks: 'webhooks',
} as const;

let ingestQueue: Queue | null = null;

export function getIngestQueue(): Queue {
  if (!ingestQueue) {
    ingestQueue = new Queue(QUEUES.ingest, { connection: connection() });
  }
  return ingestQueue;
}

export interface IngestJobData {
  documentId: string;
  workspaceId: string;
  kind: 'ingest' | 'reembed' | 'delete';
}

export async function enqueueIngest(data: IngestJobData): Promise<void> {
  await getIngestQueue().add(data.kind, data, {
    attempts: 4,
    backoff: { type: 'exponential', delay: 30_000 },
    removeOnComplete: 1000,
    removeOnFail: 5000,
  });
}

export function connectionFactory(): Redis {
  return connection();
}

let summaryQueue: Queue | null = null;

export interface SummaryJobData {
  sessionId: string;
  workspaceId: string;
  historyWindow: number;
}

export function getSummaryQueue(): Queue {
  if (!summaryQueue) {
    summaryQueue = new Queue(QUEUES.summary, { connection: connection() });
  }
  return summaryQueue;
}

export async function enqueueSummary(data: SummaryJobData): Promise<void> {
  await getSummaryQueue().add('summary', data, {
    attempts: 2,
    backoff: { type: 'fixed', delay: 5_000 },
    removeOnComplete: 1000,
    removeOnFail: 1000,
    // Coalesce rapid turns: one pending summary per session.
    jobId: `summary:${data.sessionId}`,
  });
}
