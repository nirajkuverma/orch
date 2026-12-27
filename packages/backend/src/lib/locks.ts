import { randomBytes } from 'node:crypto';
import { and, eq, lt } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { sessionLocks } from '../db/schema.js';

/**
 * Per-session advisory lock (spec §8.1). One turn per session at a time; a
 * second concurrent message must fail fast with session_busy rather than
 * interleave.
 *
 * On single-host hosting there is no Redis. MySQL's GET_LOCK is scoped to a
 * single connection and the pool may hand acquire/release different ones, so
 * instead this is a row lock in `session_locks`: an INSERT claims it, a random
 * token + expiry allow a compare-and-delete release and recovery of a stale
 * lock whose holder crashed.
 */
export class SessionBusyError extends Error {
  constructor() {
    super('session_busy');
    this.name = 'SessionBusyError';
  }
}

function isDuplicate(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const e = err as { code?: string; errno?: number };
  return e.code === 'ER_DUP_ENTRY' || e.errno === 1062;
}

export async function acquireSessionLock(
  db: Database,
  sessionId: string,
  ttlMs: number,
): Promise<string | null> {
  const token = randomBytes(16).toString('hex');
  const expiresAt = new Date(Date.now() + ttlMs);
  try {
    await db.insert(sessionLocks).values({ sessionId, token, expiresAt });
    return token;
  } catch (err) {
    if (!isDuplicate(err)) throw err;
  }
  // A lock row exists. Take it over only if it has expired; UPDATE is atomic,
  // so exactly one caller wins the recovery.
  const res = await db
    .update(sessionLocks)
    .set({ token, expiresAt })
    .where(and(eq(sessionLocks.sessionId, sessionId), lt(sessionLocks.expiresAt, new Date())));
  const affected = (res as unknown as [{ affectedRows?: number }, unknown])[0]?.affectedRows ?? 0;
  return affected > 0 ? token : null;
}

export async function releaseSessionLock(
  db: Database,
  sessionId: string,
  token: string,
): Promise<void> {
  await db
    .delete(sessionLocks)
    .where(and(eq(sessionLocks.sessionId, sessionId), eq(sessionLocks.token, token)));
}

/** Run `fn` while holding the session lock; throws SessionBusyError if taken. */
export async function withSessionLock<T>(
  db: Database,
  sessionId: string,
  ttlMs: number,
  fn: () => Promise<T>,
): Promise<T> {
  const token = await acquireSessionLock(db, sessionId, ttlMs);
  if (!token) throw new SessionBusyError();
  try {
    return await fn();
  } finally {
    await releaseSessionLock(db, sessionId, token);
  }
}
