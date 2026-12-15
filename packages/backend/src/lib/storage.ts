import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  CreateBucketCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { loadEnv } from '../config/env.js';

let client: S3Client | null = null;

function s3(): S3Client {
  if (!client) {
    const env = loadEnv();
    client = new S3Client({
      region: env.S3_REGION,
      endpoint: env.S3_ENDPOINT,
      forcePathStyle: env.S3_FORCE_PATH_STYLE,
      credentials: {
        accessKeyId: env.S3_ACCESS_KEY_ID,
        secretAccessKey: env.S3_SECRET_ACCESS_KEY,
      },
      // Only emit/validate checksums when the operation requires it. The default
      // (WHEN_SUPPORTED) adds CRC headers many S3-compatible servers (s3mock,
      // some MinIO/R2 configs) do not echo, which breaks response validation.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }
  return client;
}

function bucket(): string {
  return loadEnv().S3_BUCKET;
}

/** For tests: drop the cached client so it rebuilds from updated env. */
export function resetStorageClient(): void {
  client = null;
}

/** Create the configured bucket if it does not exist (idempotent). */
export async function ensureBucket(): Promise<void> {
  try {
    await s3().send(new CreateBucketCommand({ Bucket: bucket() }));
  } catch (e) {
    const name = (e as { name?: string }).name ?? '';
    if (name === 'BucketAlreadyOwnedByYou' || name === 'BucketAlreadyExists') return;
    // s3mock may return 200 or a benign error; ignore if it already exists.
  }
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
  contentType: string,
): Promise<void> {
  await s3().send(
    new PutObjectCommand({
      Bucket: bucket(),
      Key: key,
      Body: body,
      ContentType: contentType,
      ServerSideEncryption: 'AES256',
    }),
  );
}

export async function getObject(key: string): Promise<Buffer> {
  const res = await s3().send(new GetObjectCommand({ Bucket: bucket(), Key: key }));
  const bytes = await res.Body!.transformToByteArray();
  return Buffer.from(bytes);
}

export async function deleteObject(key: string): Promise<void> {
  await s3().send(new DeleteObjectCommand({ Bucket: bucket(), Key: key }));
}

/** Short-lived download URL for admins (default 5 minutes, spec §16.1). */
export async function signedDownloadUrl(key: string, expiresSeconds = 300): Promise<string> {
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: bucket(), Key: key }), {
    expiresIn: expiresSeconds,
  });
}
