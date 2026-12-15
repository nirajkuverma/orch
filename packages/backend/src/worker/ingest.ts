import { Worker } from 'bullmq';
import { QUEUES, connectionFactory, type IngestJobData } from '../lib/queue.js';
import { getDb } from '../db/client.js';
import { ingestDocument } from '../domain/knowledge/ingest.js';
import { SettingsService } from '../domain/settings/service.js';
import { emitEventDetached } from '../lib/events.js';
import { logger } from '../lib/logging.js';

/** Start the ingestion worker (spec §5.3). */
export function startIngestWorker(): Worker {
  const db = getDb();
  const settings = new SettingsService(db);

  const worker = new Worker<IngestJobData>(
    QUEUES.ingest,
    async (job) => {
      const { documentId, workspaceId, kind } = job.data;
      if (kind === 'delete') return; // handled by the admin delete path
      const s = await settings.get(workspaceId);
      const result = await ingestDocument(db, documentId, {
        maxDocumentChars: 2_000_000,
      });
      void s;
      if (result.status === 'failed') {
        // Parse errors are permanent; let transient errors retry via throw.
        if (result.error && /parse_failed|unsupported_type|encrypted|no_text/.test(result.error)) {
          logger.warn({ documentId, error: result.error }, 'ingest permanent failure');
          emitEventDetached(db, workspaceId, 'document.failed', { documentId, error: result.error });
          return;
        }
        throw new Error(result.error ?? 'ingest_failed');
      }
      emitEventDetached(db, workspaceId, 'document.ready', {
        documentId,
        chunks: result.chunkCount,
      });
      logger.info({ documentId, chunks: result.chunkCount }, 'ingest done');
    },
    { connection: connectionFactory(), concurrency: 2 },
  );

  worker.on('failed', (job, err) => {
    logger.error({ jobId: job?.id, err: err.message }, 'ingest job failed');
  });
  return worker;
}
