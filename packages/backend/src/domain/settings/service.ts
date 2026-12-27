import { eq, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { settings } from '../../db/schema.js';
import { normalizeSettings, defaultSettings, type Settings } from './schema.js';

export class SettingsService {
  constructor(private readonly db: Database) {}

  async get(workspaceId: string): Promise<Settings> {
    const row = await this.db
      .select({ valuesJson: settings.valuesJson })
      .from(settings)
      .where(eq(settings.workspaceId, workspaceId))
      .limit(1);
    if (row.length === 0) return defaultSettings();
    return normalizeSettings(row[0]!.valuesJson);
  }

  /** Merge a partial patch over current settings, re-normalize, and persist. */
  async patch(
    workspaceId: string,
    patch: Record<string, unknown>,
    updatedBy?: string,
  ): Promise<Settings> {
    const current = await this.get(workspaceId);
    const merged = normalizeSettings({ ...current, ...patch });
    await this.db
      .insert(settings)
      .values({ workspaceId, valuesJson: merged, updatedBy })
      .onDuplicateKeyUpdate({
        set: {
          valuesJson: merged,
          updatedBy,
          updatedAt: new Date(),
          version: (current as { version?: number }).version
            ? Number((current as { version?: number }).version) + 1
            : 2,
        },
      });
    return merged;
  }

  async ensureDefaults(workspaceId: string): Promise<Settings> {
    const merged = defaultSettings();
    await this.db
      .insert(settings)
      .values({ workspaceId, valuesJson: merged })
      // No-op on PK conflict = "do nothing" (keep existing settings).
      .onDuplicateKeyUpdate({ set: { workspaceId: sql`workspace_id` } });
    return this.get(workspaceId);
  }
}
