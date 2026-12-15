import {
  randomBytes,
  createCipheriv,
  createDecipheriv,
  hkdfSync,
} from 'node:crypto';
import { loadEnv } from '../../config/env.js';

/**
 * Envelope encryption (spec §16.2).
 *
 * A per-workspace data key is derived from the master key via HKDF using the
 * workspace id as salt, so compromising one workspace's derivation does not
 * reveal another's. Values are sealed with AES-256-GCM. `key_version` is stored
 * to allow master-key rotation.
 *
 * The serialized ciphertext format is:  v<ver>:<iv_b64>:<tag_b64>:<ct_b64>
 */

function masterKey(): Buffer {
  const env = loadEnv();
  const key = Buffer.from(env.MASTER_ENCRYPTION_KEY, 'base64');
  if (key.length !== 32) {
    throw new Error('MASTER_ENCRYPTION_KEY must decode to exactly 32 bytes (base64).');
  }
  return key;
}

function deriveDataKey(workspaceId: string): Buffer {
  const derived = hkdfSync(
    'sha256',
    masterKey(),
    Buffer.from(workspaceId, 'utf8'),
    Buffer.from('orch-secret-v1', 'utf8'),
    32,
  );
  return Buffer.from(derived);
}

export function encryptSecret(
  workspaceId: string,
  plaintext: string,
): { ciphertext: string; keyVersion: number } {
  const env = loadEnv();
  const dataKey = deriveDataKey(workspaceId);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', dataKey, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  const serialized = `v${env.MASTER_KEY_VERSION}:${iv.toString('base64')}:${tag.toString(
    'base64',
  )}:${ct.toString('base64')}`;
  return { ciphertext: serialized, keyVersion: env.MASTER_KEY_VERSION };
}

export function decryptSecret(workspaceId: string, serialized: string): string {
  const parts = serialized.split(':');
  if (parts.length !== 4) throw new Error('Malformed ciphertext');
  const [, ivB64, tagB64, ctB64] = parts;
  const dataKey = deriveDataKey(workspaceId);
  const decipher = createDecipheriv(
    'aes-256-gcm',
    dataKey,
    Buffer.from(ivB64!, 'base64'),
  );
  decipher.setAuthTag(Buffer.from(tagB64!, 'base64'));
  const pt = Buffer.concat([
    decipher.update(Buffer.from(ctB64!, 'base64')),
    decipher.final(),
  ]);
  return pt.toString('utf8');
}
