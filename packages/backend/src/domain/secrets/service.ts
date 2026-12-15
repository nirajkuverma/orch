import { and, eq } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { secrets } from '../../db/schema.js';
import { encryptSecret, decryptSecret } from './crypto.js';

/**
 * Secrets are write-only through the API: this service never exposes a value
 * back to HTTP. Only internal callers (provider adapter, webhook signer) read
 * plaintext via `resolve`.
 */
export class SecretsService {
  constructor(private readonly db: Database) {}

  /** Create or replace a secret by name. Returns only the name (never value). */
  async put(
    workspaceId: string,
    name: string,
    value: string,
    createdBy?: string,
  ): Promise<{ name: string }> {
    const { ciphertext, keyVersion } = encryptSecret(workspaceId, value);
    await this.db
      .insert(secrets)
      .values({ workspaceId, name, ciphertext, keyVersion, createdBy })
      .onConflictDoUpdate({
        target: [secrets.workspaceId, secrets.name],
        set: { ciphertext, keyVersion },
      });
    return { name };
  }

  /** List secret names only — never ciphertext or plaintext. */
  async listNames(workspaceId: string): Promise<string[]> {
    const rows = await this.db
      .select({ name: secrets.name })
      .from(secrets)
      .where(eq(secrets.workspaceId, workspaceId));
    return rows.map((r) => r.name);
  }

  async remove(workspaceId: string, name: string): Promise<void> {
    await this.db
      .delete(secrets)
      .where(and(eq(secrets.workspaceId, workspaceId), eq(secrets.name, name)));
  }

  /** Internal-only: decrypt a secret for use at send time. */
  async resolve(workspaceId: string, name: string): Promise<string | undefined> {
    const row = await this.db
      .select({ ciphertext: secrets.ciphertext })
      .from(secrets)
      .where(and(eq(secrets.workspaceId, workspaceId), eq(secrets.name, name)))
      .limit(1);
    if (row.length === 0) return undefined;
    return decryptSecret(workspaceId, row[0]!.ciphertext);
  }

  /** Internal-only: resolve a set of names to a {name: value} map. */
  async resolveMany(
    workspaceId: string,
    names: string[],
  ): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const name of names) {
      const v = await this.resolve(workspaceId, name);
      if (v !== undefined) out[name] = v;
    }
    return out;
  }
}
