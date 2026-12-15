import type { Database } from '../db/client.js';
import { SettingsService } from '../domain/settings/service.js';
import { SecretsService } from '../domain/secrets/service.js';
import { callWebhook } from '../domain/tools/webhook.js';
import { logger } from './logging.js';

export type OrcEvent =
  | 'lead.created'
  | 'session.flagged'
  | 'document.ready'
  | 'document.failed';

/**
 * Deliver an outbound event to the workspace's configured webhook (spec §15.4),
 * signed, with up to 5 attempts and exponential backoff. Best-effort: failures
 * are logged, never thrown into the caller's path. Runs detached.
 */
export async function emitEvent(
  db: Database,
  workspaceId: string,
  event: OrcEvent,
  data: Record<string, unknown>,
): Promise<void> {
  const settings = await new SettingsService(db).get(workspaceId);
  if (!settings.event_webhook_url) return;
  const secret = (await new SecretsService(db).resolve(workspaceId, 'event_webhook_secret')) ?? '';

  for (let attempt = 1; attempt <= 5; attempt++) {
    const res = await callWebhook({
      url: settings.event_webhook_url,
      secret,
      payload: { event, workspace_id: workspaceId, data, at: new Date().toISOString() },
      timeoutMs: 10000,
      allowHosts: settings.provider_host_allowlist,
    });
    if (res.ok) {
      logger.info({ event, workspaceId, attempt }, 'event delivered');
      return;
    }
    if (attempt < 5) await delay(400 * attempt * attempt);
  }
  logger.warn({ event, workspaceId }, 'event delivery failed after retries');
}

/** Fire-and-forget wrapper that never rejects. */
export function emitEventDetached(
  db: Database,
  workspaceId: string,
  event: OrcEvent,
  data: Record<string, unknown>,
): void {
  void emitEvent(db, workspaceId, event, data).catch((e) =>
    logger.warn({ err: (e as Error).message, event }, 'event emit error'),
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
