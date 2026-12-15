import { getRedis } from './redis.js';

/**
 * Sliding-window rate limiter (spec §10.2) backed by a Redis sorted set of
 * request timestamps per key. Each check drops timestamps older than the
 * window, counts the rest, and (if under the limit) records the new one.
 */
export interface RateResult {
  allowed: boolean;
  remaining: number;
  /** Seconds until the window frees a slot (approximate). */
  resetSeconds: number;
}

const SCRIPT = `
local key = KEYS[1]
local now = tonumber(ARGV[1])
local window = tonumber(ARGV[2])
local limit = tonumber(ARGV[3])
local member = ARGV[4]
redis.call("ZREMRANGEBYSCORE", key, 0, now - window)
local count = redis.call("ZCARD", key)
if count < limit then
  redis.call("ZADD", key, now, member)
  redis.call("PEXPIRE", key, window)
  return {1, limit - count - 1, 0}
end
local oldest = redis.call("ZRANGE", key, 0, 0, "WITHSCORES")
local reset = 0
if oldest[2] then
  reset = math.ceil((tonumber(oldest[2]) + window - now) / 1000)
end
return {0, 0, reset}`;

export async function checkRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
): Promise<RateResult> {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  const member = `${now}-${Math.random().toString(36).slice(2)}`;
  const res = (await getRedis().eval(
    SCRIPT,
    1,
    `rl:${key}`,
    String(now),
    String(windowMs),
    String(limit),
    member,
  )) as [number, number, number];
  return { allowed: res[0] === 1, remaining: Math.max(0, res[1]), resetSeconds: res[2] };
}
