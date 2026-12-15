import { describe, it, expect, beforeAll } from 'vitest';
import { resetEnvCache } from '../config/env.js';

beforeAll(() => {
  process.env.DATABASE_URL = 'postgres://x:x@localhost:5432/x';
  process.env.MASTER_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString('base64');
  process.env.AUTH_SECRET = Buffer.alloc(48, 1).toString('base64');
  process.env.PROVIDER_PRIVATE_HOST_ALLOWLIST = '';
  resetEnvCache();
});

describe('SSRF guard', () => {
  it('ACCEPTANCE: refuses 127.0.0.1', async () => {
    const { assertSafeUrl } = await import('./ssrf.js');
    await expect(assertSafeUrl('http://127.0.0.1:8080/x', { requireHttps: false })).rejects.toThrow();
  });

  it('ACCEPTANCE: refuses the metadata address 169.254.169.254', async () => {
    const { assertSafeUrl } = await import('./ssrf.js');
    await expect(
      assertSafeUrl('http://169.254.169.254/latest/meta-data/', { requireHttps: false }),
    ).rejects.toThrow();
  });

  it('refuses private ranges (10.x, 192.168.x)', async () => {
    const { assertSafeUrl } = await import('./ssrf.js');
    await expect(assertSafeUrl('http://10.0.0.5/', { requireHttps: false })).rejects.toThrow();
    await expect(
      assertSafeUrl('http://192.168.1.1/', { requireHttps: false }),
    ).rejects.toThrow();
  });

  it('refuses non-http(s) schemes', async () => {
    const { assertSafeUrl } = await import('./ssrf.js');
    await expect(assertSafeUrl('file:///etc/passwd')).rejects.toThrow();
  });

  it('requires https by default', async () => {
    const { assertSafeUrl } = await import('./ssrf.js');
    await expect(assertSafeUrl('http://8.8.8.8/')).rejects.toThrow();
  });

  it('allows a public IP literal over https', async () => {
    const { assertSafeUrl } = await import('./ssrf.js');
    await expect(assertSafeUrl('https://8.8.8.8/')).resolves.toBeTruthy();
  });

  it('allows a loopback host when explicitly allowlisted', async () => {
    const { assertSafeUrl } = await import('./ssrf.js');
    await expect(
      assertSafeUrl('http://127.0.0.1:9999/', {
        requireHttps: false,
        allowHosts: ['127.0.0.1'],
      }),
    ).resolves.toBeTruthy();
  });
});
