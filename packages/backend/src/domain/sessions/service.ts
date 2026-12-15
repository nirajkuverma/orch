import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { eq, and } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import type { Database } from '../../db/client.js';
import { sessions, messages, traces, toolRuns } from '../../db/schema.js';
import { loadEnv } from '../../config/env.js';

/** Hash a visitor token for storage; only the HMAC is ever persisted (§12.3). */
function hashToken(token: string): string {
  return createHmac('sha256', loadEnv().AUTH_SECRET).update(token).digest('hex');
}

/** HMAC a client IP with the workspace salt; raw IPs are never stored (§16). */
export function hashIp(ip: string, salt: string): string {
  return createHmac('sha256', salt).update(ip).digest('hex');
}

export class SessionsService {
  constructor(private readonly db: Database) {}

  /** Lazily create a session; returns the public id and the one-time token. */
  async create(
    workspaceId: string,
    meta: { ipHash?: string | null; userAgent?: string; origin?: string; pageUrl?: string; locale?: string },
  ): Promise<{ publicId: string; token: string }> {
    const token = randomBytes(32).toString('base64url');
    const publicId = uuidv7();
    await this.db.insert(sessions).values({
      workspaceId,
      publicId,
      tokenHash: hashToken(token),
      ipHash: meta.ipHash ?? undefined,
      userAgent: meta.userAgent,
      origin: meta.origin,
      pageUrl: meta.pageUrl,
      locale: meta.locale,
      status: 'active',
    });
    return { publicId, token };
  }

  async getByPublicId(workspaceId: string, publicId: string) {
    const rows = await this.db
      .select()
      .from(sessions)
      .where(and(eq(sessions.workspaceId, workspaceId), eq(sessions.publicId, publicId)))
      .limit(1);
    return rows[0] ?? null;
  }

  /** Constant-time check of a presented visitor token against the stored hash. */
  verifyToken(storedHash: string, token: string): boolean {
    const expected = Buffer.from(storedHash, 'hex');
    const got = Buffer.from(hashToken(token), 'hex');
    if (expected.length !== got.length) return false;
    return timingSafeEqual(expected, got);
  }

  async listItems(sessionId: string) {
    return this.db
      .select()
      .from(messages)
      .where(eq(messages.sessionId, sessionId))
      .orderBy(messages.seq);
  }

  /** Forget-me (spec §12): remove the session and all derived records. */
  async forget(workspaceId: string, publicId: string): Promise<boolean> {
    const session = await this.getByPublicId(workspaceId, publicId);
    if (!session) return false;
    // messages, traces and tool_runs cascade on session delete (FKs).
    await this.db.delete(sessions).where(eq(sessions.id, session.id));
    return true;
  }
}

// Re-exported so the admin forget path can reuse the same table set.
export { messages, traces, toolRuns };
