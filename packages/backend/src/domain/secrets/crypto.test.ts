import { describe, it, expect, beforeAll } from 'vitest';
import { resetEnvCache } from '../../config/env.js';

beforeAll(() => {
  process.env.DATABASE_URL = 'postgres://x:x@localhost:5432/x';
  process.env.MASTER_ENCRYPTION_KEY = Buffer.alloc(32, 3).toString('base64');
  process.env.AUTH_SECRET = Buffer.alloc(48, 4).toString('base64');
  resetEnvCache();
});

describe('secret envelope encryption', () => {
  it('round-trips a value', async () => {
    const { encryptSecret, decryptSecret } = await import('./crypto.js');
    const { ciphertext } = encryptSecret('ws-1', 'sk-super-secret');
    expect(ciphertext).not.toContain('sk-super-secret');
    expect(decryptSecret('ws-1', ciphertext)).toBe('sk-super-secret');
  });

  it('derives different keys per workspace (cross-ws decrypt fails)', async () => {
    const { encryptSecret, decryptSecret } = await import('./crypto.js');
    const { ciphertext } = encryptSecret('ws-A', 'value');
    expect(() => decryptSecret('ws-B', ciphertext)).toThrowError();
  });

  it('produces a different ciphertext each time (random IV)', async () => {
    const { encryptSecret } = await import('./crypto.js');
    const a = encryptSecret('ws-1', 'same').ciphertext;
    const b = encryptSecret('ws-1', 'same').ciphertext;
    expect(a).not.toBe(b);
  });
});
