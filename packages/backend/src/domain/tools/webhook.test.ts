import { describe, it, expect, beforeAll } from 'vitest';
import { signWebhook, verifyWebhook } from './webhook.js';
import { resetEnvCache } from '../../config/env.js';

beforeAll(() => {
  process.env.DATABASE_URL = 'postgres://x:x@localhost:5432/x';
  process.env.MASTER_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString('base64');
  process.env.AUTH_SECRET = Buffer.alloc(48, 5).toString('base64');
  resetEnvCache();
});

describe('webhook signing', () => {
  it('signs and verifies', () => {
    const now = 1_700_000_000;
    const sig = signWebhook('shh', '{"a":1}', now);
    expect(verifyWebhook('shh', '{"a":1}', sig, now)).toBe(true);
  });

  it('rejects a tampered body', () => {
    const now = 1_700_000_000;
    const sig = signWebhook('shh', '{"a":1}', now);
    expect(verifyWebhook('shh', '{"a":2}', sig, now)).toBe(false);
  });

  it('rejects signatures older than 5 minutes', () => {
    const t = 1_700_000_000;
    const sig = signWebhook('shh', 'body', t);
    expect(verifyWebhook('shh', 'body', sig, t + 301)).toBe(false);
    expect(verifyWebhook('shh', 'body', sig, t + 299)).toBe(true);
  });

  it('rejects a wrong secret', () => {
    const now = 1_700_000_000;
    const sig = signWebhook('shh', 'body', now);
    expect(verifyWebhook('different', 'body', sig, now)).toBe(false);
  });
});
