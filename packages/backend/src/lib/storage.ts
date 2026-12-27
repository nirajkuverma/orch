import { mkdir, writeFile, readFile, unlink, rm } from 'node:fs/promises';
import { dirname, join, resolve, sep } from 'node:path';
import { loadEnv } from '../config/env.js';

/**
 * Local-disk object storage. On single-host cPanel deploys there is no S3, so
 * objects are files under STORAGE_DIR, keyed exactly as the old S3 keys. The
 * public interface (putObject/getObject/deleteObject/documentStorageKey) is
 * unchanged so callers do not care which backend is in use.
 */

function baseDir(): string {
  return resolve(loadEnv().STORAGE_DIR);
}

/** Resolve a storage key to an absolute path, refusing escapes via `..`. */
function pathFor(key: string): string {
  const base = baseDir();
  const full = resolve(base, key);
  if (full !== base && !full.startsWith(base + sep)) {
    throw new Error('invalid_storage_key');
  }
  return full;
}

/** For tests: no cached client to reset, but kept for interface compatibility. */
export function resetStorageClient(): void {
  /* no-op for local disk */
}

/** Ensure the storage root exists (idempotent). */
export async function ensureBucket(): Promise<void> {
  await mkdir(baseDir(), { recursive: true });
}

/** Storage key layout: workspaces/{id}/documents/{doc}/v{n}/{filename} */
export function documentStorageKey(
  workspaceId: string,
  documentId: string,
  version: number,
  filename: string,
): string {
  const safe = filename.replace(/[^\w.\-]+/g, '_');
  return `workspaces/${workspaceId}/documents/${documentId}/v${version}/${safe}`;
}

export async function putObject(
  key: string,
  body: Buffer | Uint8Array,
  _contentType: string,
): Promise<void> {
  const path = pathFor(key);
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, body);
}

export async function getObject(key: string): Promise<Buffer> {
  return readFile(pathFor(key));
}

export async function deleteObject(key: string): Promise<void> {
  try {
    await unlink(pathFor(key));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
  }
}

/**
 * Recursively delete everything under a key prefix (e.g. all files for one
 * workspace: `workspaces/{id}`). Used when a workspace is deleted — the DB rows
 * cascade away, but the uploaded files on disk must be removed explicitly.
 * The prefix is resolved through pathFor so it cannot escape STORAGE_DIR.
 */
export async function deletePrefix(prefix: string): Promise<void> {
  const path = pathFor(prefix);
  if (path === baseDir()) throw new Error('refusing_to_delete_storage_root');
  await rm(path, { recursive: true, force: true });
}

/**
 * Local filesystem has no signed URLs. Admin downloads are streamed by the
 * download route via getObject instead; kept only so the key layout helper
 * module stays the single source of truth for paths.
 */
export function localObjectPath(key: string): string {
  return join(baseDir(), key);
}
