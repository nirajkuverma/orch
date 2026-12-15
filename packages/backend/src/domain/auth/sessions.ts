import { randomBytes } from 'node:crypto';
import { getRedis } from '../../lib/redis.js';
import { loadEnv } from '../../config/env.js';

export interface AdminSession {
  userId: string;
  csrfToken: string;
  createdAt: number;
}

const PREFIX = 'adminsess:';

function key(sid: string): string {
  return PREFIX + sid;
}

/** Create a session, returning the opaque session id (cookie value). */
export async function createSession(userId: string): Promise<{
  sid: string;
  csrfToken: string;
}> {
  const env = loadEnv();
  const sid = randomBytes(32).toString('base64url');
  const csrfToken = randomBytes(32).toString('base64url');
  const record: AdminSession = { userId, csrfToken, createdAt: Date.now() };
  await getRedis().set(
    key(sid),
    JSON.stringify(record),
    'EX',
    env.SESSION_TTL_HOURS * 3600,
  );
  return { sid, csrfToken };
}

export async function getSession(sid: string): Promise<AdminSession | null> {
  if (!sid) return null;
  const raw = await getRedis().get(key(sid));
  return raw ? (JSON.parse(raw) as AdminSession) : null;
}

export async function destroySession(sid: string): Promise<void> {
  if (sid) await getRedis().del(key(sid));
}
