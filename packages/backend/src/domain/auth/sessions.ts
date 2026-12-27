import { randomBytes } from 'node:crypto';
import { and, eq, gt, lt } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { adminSessions } from '../../db/schema.js';
import { loadEnv } from '../../config/env.js';

export interface AdminSession {
  userId: string;
  csrfToken: string;
  createdAt: number;
}

/** Create a session, returning the opaque session id (cookie value). */
export async function createSession(
  db: Database,
  userId: string,
): Promise<{ sid: string; csrfToken: string }> {
  const env = loadEnv();
  const sid = randomBytes(32).toString('base64url');
  const csrfToken = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 3600 * 1000);
  await db.insert(adminSessions).values({ sid, userId, csrfToken, expiresAt });
  return { sid, csrfToken };
}

export async function getSession(db: Database, sid: string): Promise<AdminSession | null> {
  if (!sid) return null;
  const [row] = await db
    .select()
    .from(adminSessions)
    .where(and(eq(adminSessions.sid, sid), gt(adminSessions.expiresAt, new Date())))
    .limit(1);
  if (!row) return null;
  return { userId: row.userId, csrfToken: row.csrfToken, createdAt: row.createdAt.getTime() };
}

export async function destroySession(db: Database, sid: string): Promise<void> {
  if (sid) await db.delete(adminSessions).where(eq(adminSessions.sid, sid));
}

/** Opportunistically delete expired sessions (called from the job drain). */
export async function purgeExpiredSessions(db: Database, now: Date = new Date()): Promise<void> {
  await db.delete(adminSessions).where(lt(adminSessions.expiresAt, now));
}
