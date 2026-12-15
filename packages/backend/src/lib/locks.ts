import { randomBytes } from 'node:crypto';
import { getRedis } from './redis.js';

/**
 * Per-session advisory lock (spec §8.1). One turn per session at a time; a
 * second concurrent message must fail fast with session_busy rather than
 * interleave. Implemented as SET NX PX with a random token and a
 * compare-and-delete release so we never free someone else's lock.
 */
export class SessionBusyError extends Error {
  constructor() {
    super('session_busy');
    this.name = 'SessionBusyError';
  }
}

const RELEASE = `
if redis.call("get", KEYS[1]) == ARGV[1] then
  return redis.call("del", KEYS[1])
else
  return 0
end`;

function lockKey(sessionId: string): string {
  return `lock:session:${sessionId}`;
}

export async function acquireSessionLock(
  sessionId: string,
  ttlMs: number,
): Promise<string | null> {
  const token = randomBytes(16).toString('hex');
  const res = await getRedis().set(lockKey(sessionId), token, 'PX', ttlMs, 'NX');
  return res === 'OK' ? token : null;
}

export async function releaseSessionLock(sessionId: string, token: string): Promise<void> {
  await getRedis().eval(RELEASE, 1, lockKey(sessionId), token);
}

/** Run `fn` while holding the session lock; throws SessionBusyError if taken. */
export async function withSessionLock<T>(
  sessionId: string,
  ttlMs: number,
  fn: () => Promise<T>,
): Promise<T> {
  const token = await acquireSessionLock(sessionId, ttlMs);
  if (!token) throw new SessionBusyError();
  try {
    return await fn();
  } finally {
    await releaseSessionLock(sessionId, token);
  }
}
