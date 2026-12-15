import { and, eq, count } from 'drizzle-orm';
import { AppError, badRequest, notFound } from '@orch/shared';
import type { Database } from '../../db/client.js';
import { documents, documentVersions, chunks } from '../../db/schema.js';
import { putObject, deleteObject, documentStorageKey } from '../../lib/storage.js';
import { SettingsService } from '../settings/service.js';
import { sha256 } from './hash.js';

const MAX_FILES_PER_WORKSPACE = 2000;

export interface UploadInput {
  filename: string;
  mimeType: string;
  buffer: Buffer;
  title?: string;
  collectionId?: string;
  tags?: string[];
  sourceUrl?: string;
  isPublished?: boolean;
}

export type EnqueueIngest = (data: {
  documentId: string;
  workspaceId: string;
  kind: 'ingest';
}) => Promise<void>;

export class KnowledgeService {
  private settings: SettingsService;
  constructor(
    private readonly db: Database,
    private readonly enqueue: EnqueueIngest,
  ) {
    this.settings = new SettingsService(db);
  }

  async upload(
    workspaceId: string,
    input: UploadInput,
    userId?: string,
  ): Promise<{ documentId: string; duplicate: boolean }> {
    const settings = await this.settings.get(workspaceId);
    const maxBytes = settings.max_upload_mb * 1024 * 1024;
    if (input.buffer.length > maxBytes) {
      throw badRequest('file_too_large', `File exceeds ${settings.max_upload_mb} MB`);
    }

    const countRows = await this.db
      .select({ value: count() })
      .from(documents)
      .where(eq(documents.workspaceId, workspaceId));
    const existingCount = countRows[0]?.value ?? 0;
    if (existingCount >= MAX_FILES_PER_WORKSPACE) {
      throw badRequest('quota_exceeded', 'Workspace document limit reached');
    }

    const hash = sha256(input.buffer);
    const dup = await this.db.query.documents.findFirst({
      where: (d, { and: a, eq: e }) => a(e(d.workspaceId, workspaceId), e(d.sha256, hash)),
    });
    if (dup) return { documentId: dup.id, duplicate: true };

    // Insert the document row first to get an id for the storage key.
    const [doc] = await this.db
      .insert(documents)
      .values({
        workspaceId,
        title: input.title || input.filename,
        filename: input.filename,
        mimeType: input.mimeType,
        sizeBytes: input.buffer.length,
        storageKey: 'pending',
        sha256: hash,
        status: 'uploaded',
        collectionId: input.collectionId,
        tagsJson: input.tags ?? [],
        sourceUrl: input.sourceUrl,
        isPublished: input.isPublished ?? true,
        uploadedBy: userId,
      })
      .returning();

    const key = documentStorageKey(workspaceId, doc!.id, 1, input.filename);
    await putObject(key, input.buffer, input.mimeType);
    await this.db.update(documents).set({ storageKey: key }).where(eq(documents.id, doc!.id));
    await this.db.insert(documentVersions).values({
      documentId: doc!.id,
      version: 1,
      storageKey: key,
      sha256: hash,
      uploadedBy: userId,
    });

    await this.enqueue({ documentId: doc!.id, workspaceId, kind: 'ingest' });
    return { documentId: doc!.id, duplicate: false };
  }

  /** Replace a file: new version, re-ingest (chunks swap atomically on ready). */
  async replace(
    workspaceId: string,
    documentId: string,
    input: Pick<UploadInput, 'filename' | 'mimeType' | 'buffer'>,
    userId?: string,
  ): Promise<void> {
    const doc = await this.get(workspaceId, documentId);
    if (!doc) throw notFound('not_found', 'Document not found');
    const hash = sha256(input.buffer);
    const version = doc.version + 1;
    const key = documentStorageKey(workspaceId, documentId, version, input.filename);
    await putObject(key, input.buffer, input.mimeType);
    await this.db.insert(documentVersions).values({
      documentId,
      version,
      storageKey: key,
      sha256: hash,
      uploadedBy: userId,
    });
    await this.db
      .update(documents)
      .set({
        filename: input.filename,
        mimeType: input.mimeType,
        sizeBytes: input.buffer.length,
        storageKey: key,
        sha256: hash,
        version,
        status: 'uploaded',
        updatedAt: new Date(),
      })
      .where(eq(documents.id, documentId));
    await this.enqueue({ documentId, workspaceId, kind: 'ingest' });
  }

  async get(workspaceId: string, id: string) {
    const rows = await this.db
      .select()
      .from(documents)
      .where(and(eq(documents.workspaceId, workspaceId), eq(documents.id, id)))
      .limit(1);
    return rows[0] ?? null;
  }

  async list(workspaceId: string) {
    return this.db.select().from(documents).where(eq(documents.workspaceId, workspaceId));
  }

  async chunksOf(workspaceId: string, documentId: string) {
    return this.db
      .select()
      .from(chunks)
      .where(and(eq(chunks.workspaceId, workspaceId), eq(chunks.documentId, documentId)))
      .orderBy(chunks.chunkIndex);
  }

  async setPublished(workspaceId: string, id: string, published: boolean) {
    await this.db
      .update(documents)
      .set({ isPublished: published, updatedAt: new Date() })
      .where(and(eq(documents.workspaceId, workspaceId), eq(documents.id, id)));
  }

  async setDisabled(workspaceId: string, id: string, disabled: boolean) {
    await this.db
      .update(documents)
      .set({ status: disabled ? 'disabled' : 'ready', updatedAt: new Date() })
      .where(and(eq(documents.workspaceId, workspaceId), eq(documents.id, id)));
  }

  /** Delete chunks, versions and stored files in one job (spec §5.8). */
  async remove(workspaceId: string, id: string): Promise<void> {
    const doc = await this.get(workspaceId, id);
    if (!doc) return;
    const versions = await this.db
      .select()
      .from(documentVersions)
      .where(eq(documentVersions.documentId, id));
    for (const v of versions) {
      await deleteObject(v.storageKey).catch(() => {});
    }
    if (doc.storageKey && doc.storageKey !== 'pending') {
      await deleteObject(doc.storageKey).catch(() => {});
    }
    // Chunks and versions cascade on document delete.
    await this.db
      .delete(documents)
      .where(and(eq(documents.workspaceId, workspaceId), eq(documents.id, id)));
  }

  /** Create a snippet (manual knowledge) as a markdown document (spec §5.9). */
  async createSnippet(
    workspaceId: string,
    input: { title: string; body: string; isPublished?: boolean },
    userId?: string,
  ): Promise<{ documentId: string; duplicate: boolean }> {
    const buffer = Buffer.from(input.body, 'utf8');
    return this.upload(
      workspaceId,
      {
        filename: `${input.title}.md`,
        mimeType: 'text/markdown',
        buffer,
        title: input.title,
        isPublished: input.isPublished ?? true,
      },
      userId,
    );
  }
}

export { AppError };
