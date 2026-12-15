import { Redis } from 'ioredis';
import { loadEnv } from '../config/env.js';

let client: Redis | null = null;

/** Shared Redis connection for locks, rate limits and daily counters. */
export function getRedis(): Redis {
  if (!client) {
    const env = loadEnv();
    client = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null });
  }
  return client;
}

/**
 * BullMQ requires its own connection options (maxRetriesPerRequest: null).
 * Workers and queues build their own Redis instances from this URL.
 */
export function bullConnection(): { url: string } {
  return { url: loadEnv().REDIS_URL };
}

export async function closeRedis(): Promise<void> {
  if (client) {
    await client.quit();
    client = null;
  }
}
