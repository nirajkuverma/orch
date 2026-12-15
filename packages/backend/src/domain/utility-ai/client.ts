import { assertSafeUrl } from '../../lib/ssrf.js';
import { SettingsService } from '../settings/service.js';
import { SecretsService } from '../secrets/service.js';
import type { Database } from '../../db/client.js';

/**
 * OpenAI-compatible client for utility tasks (spec §8.5 summaries; the
 * embeddings seam for a future vector build). Configured per workspace via
 * settings.utility_endpoint / utility_chat_model. Returns null when no utility
 * endpoint is configured so callers degrade gracefully.
 */
export interface Utility {
  complete(system: string, user: string): Promise<string | null>;
}

export class UtilityAI {
  constructor(private readonly db: Database) {}

  /** Bind the client to a workspace's configured utility endpoint. */
  async forWorkspace(workspaceId: string): Promise<Utility> {
    const settings = await new SettingsService(this.db).get(workspaceId);
    if (!settings.utility_endpoint) {
      return { complete: async () => null };
    }
    const apiKey = (await new SecretsService(this.db).resolve(workspaceId, 'utility_api_key')) ?? '';
    const endpoint = settings.utility_endpoint;
    const model = settings.utility_chat_model || 'gpt-4o-mini';
    const timeoutMs = settings.utility_timeout_s * 1000;
    const allow = settings.provider_host_allowlist;

    return {
      async complete(system: string, user: string): Promise<string | null> {
        await assertSafeUrl(endpoint, { allowHosts: allow });
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const res = await fetch(endpoint, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
            },
            body: JSON.stringify({
              model,
              messages: [
                { role: 'system', content: system },
                { role: 'user', content: user },
              ],
              temperature: 0.2,
            }),
            redirect: 'manual',
            signal: controller.signal,
          });
          if (!res.ok) return null;
          const json = (await res.json()) as {
            choices?: { message?: { content?: string } }[];
          };
          return json.choices?.[0]?.message?.content?.trim() ?? null;
        } catch {
          return null;
        } finally {
          clearTimeout(timer);
        }
      },
    };
  }
}
