import { describe, it, expect, beforeAll } from 'vitest';
import { getHarness, getStorage } from './harness.js';

beforeAll(async () => {
  await getHarness();
  await getStorage();
}, 180_000);

describe('S3-compatible storage (s3mock)', () => {
  it('puts, gets and deletes an object', async () => {
    const { putObject, getObject, deleteObject } = await import('../src/lib/storage.js');
    const key = 'workspaces/w1/documents/d1/v1/hello.txt';
    await putObject(key, Buffer.from('hello world'), 'text/plain');
    const got = await getObject(key);
    expect(got.toString('utf8')).toBe('hello world');
    await deleteObject(key);
  });
});
