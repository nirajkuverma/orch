import { Worker } from 'bullmq';
import { QUEUES, connectionFactory, type SummaryJobData } from '../lib/queue.js';
import { getDb } from '../db/client.js';
import { UtilityAI } from '../domain/utility-ai/client.js';
import { summarizeSession } from '../domain/orchestration/summary.js';
import { logger } from '../lib/logging.js';

/** Conversation-summary worker (spec §8.5). */
export function startSummaryWorker(): Worker {
  const db = getDb();
  const factory = new UtilityAI(db);

  const worker = new Worker<SummaryJobData>(
    QUEUES.summary,
    async (job) => {
      const { sessionId, workspaceId, historyWindow } = job.data;
      const utility = await factory.forWorkspace(workspaceId);
      const summary = await summarizeSession(db, utility, sessionId, historyWindow);
      logger.info({ sessionId, summarised: Boolean(summary) }, 'summary job done');
    },
    { connection: connectionFactory(), concurrency: 2 },
  );
  worker.on('failed', (_job, err) => logger.error({ err: err.message }, 'summary job failed'));
  return worker;
}
