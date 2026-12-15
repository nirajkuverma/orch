import { Queue, Worker } from 'bullmq';
import { QUEUES, connectionFactory } from '../lib/queue.js';
import { getDb } from '../db/client.js';
import { runRetention } from '../domain/retention/service.js';
import { logger } from '../lib/logging.js';

const DAILY_JOB = 'daily-retention';

/**
 * Start the retention worker and schedule the daily job (spec §15.5). The
 * repeatable job runs runRetention across every workspace. An operator alert if
 * it has not run in 3 days is left to the monitoring layer.
 */
export async function startRetentionWorker(): Promise<Worker> {
  const db = getDb();
  const queue = new Queue(QUEUES.retention, { connection: connectionFactory() });
  // Idempotent schedule: once per day at 03:30 UTC.
  await queue.add(DAILY_JOB, {}, {
    repeat: { pattern: '30 3 * * *' },
    jobId: DAILY_JOB,
    removeOnComplete: 100,
    removeOnFail: 100,
  });

  const worker = new Worker(
    QUEUES.retention,
    async () => {
      const result = await runRetention(db);
      logger.info(result, 'retention job finished');
      return result;
    },
    { connection: connectionFactory(), concurrency: 1 },
  );
  worker.on('failed', (_job, err) => logger.error({ err: err.message }, 'retention job failed'));
  return worker;
}
