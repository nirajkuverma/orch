/**
 * Sliding-window rate limiter (spec §10.2). On single-process cPanel hosting
 * there is no Redis, so this keeps per-key request timestamps in memory. Each
 * check drops timestamps older than the window, counts the rest, and (if under
 * the limit) records the new one. State is per-process; that is acceptable
 * because the app runs as a single Node process.
 */
export interface RateResult {
  allowed: boolean;
  remaining: number;
  /** Seconds until the window frees a slot (approximate). */
  resetSeconds: number;
}

const buckets = new Map<string, number[]>();
let lastSweep = 0;

/** Drop keys whose newest timestamp is older than `maxWindowMs` to cap memory. */
function sweep(now: number, maxWindowMs: number): void {
  if (now - lastSweep < 60_000) return;
  lastSweep = now;
  for (const [k, stamps] of buckets) {
    if (stamps.length === 0 || stamps[stamps.length - 1]! < now - maxWindowMs) {
      buckets.delete(k);
    }
  }
}

export function checkRateLimit(
  key: string,
  limit: number,
  windowSeconds: number,
): RateResult {
  const now = Date.now();
  const windowMs = windowSeconds * 1000;
  sweep(now, windowMs);

  const k = `rl:${key}`;
  const stamps = (buckets.get(k) ?? []).filter((t) => t > now - windowMs);
  if (stamps.length < limit) {
    stamps.push(now);
    buckets.set(k, stamps);
    return { allowed: true, remaining: Math.max(0, limit - stamps.length), resetSeconds: 0 };
  }
  buckets.set(k, stamps);
  const oldest = stamps[0]!;
  const resetSeconds = Math.max(0, Math.ceil((oldest + windowMs - now) / 1000));
  return { allowed: false, remaining: 0, resetSeconds };
}

/** For tests: clear all rate-limit state. */
export function resetRateLimits(): void {
  buckets.clear();
  lastSweep = 0;
}
