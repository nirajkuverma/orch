import { sql, eq } from 'drizzle-orm';
import { sha256 as sha } from './hash.js';
import type { Database, DbExecutor } from '../../db/client.js';
import { documents, chunks } from '../../db/schema.js';
import { getObject } from '../../lib/storage.js';
import { detectFormat, parseByFormat, ParseError } from './parsers/index.js';
import { cleanBlocks } from './clean.js';
import { chunkBlocks } from './chunk.js';
import { detectLanguage, safeDictionary } from './language.js';
import type { BuiltChunk } from './types.js';

export interface IngestResult {
  status: 'ready' | 'failed';
  chunkCount: number;
  tokenCount: number;
  error?: string;
}

/**
 * Full ingestion pipeline for one document (spec §5.3). Runs synchronously;
 * the BullMQ worker calls this. Keyword-only build: the embed step is a no-op.
 * Chunks are swapped atomically so existing chunks stay searchable until the
 * new ones are indexed (spec §5.2 replace-a-file).
 */
export async function ingestDocument(
  db: Database,
  documentId: string,
  opts: { maxDocumentChars?: number } = {},
): Promise<IngestResult> {
  const doc = await db.query.documents.findFirst({
    where: (d, { eq: e }) => e(d.id, documentId),
  });
  if (!doc) return { status: 'failed', chunkCount: 0, tokenCount: 0, error: 'document_not_found' };

  await db
    .update(documents)
    .set({ status: 'processing', error: null })
    .where(eq(documents.id, documentId));

  try {
    // 1. Extract
    const buffer = await getObject(doc.storageKey);
    const format = await detectFormat(buffer, {
      mimeType: doc.mimeType,
      filename: doc.filename,
    });
    const parsed = await parseByFormat(format, buffer);

    if (parsed.empty || parsed.blocks.length === 0) {
      // Keyword-only build: no OCR. A scanned/empty PDF yields no text.
      throw new ParseError('no_text', 'No extractable text (scanned document?)');
    }

    // 2. Clean
    const { blocks } = cleanBlocks(parsed.blocks, {
      maxDocumentChars: opts.maxDocumentChars,
    });

    // 3. Detect language
    const sampleText = blocks.map((b) => b.text).join(' ').slice(0, 4000);
    const language = detectLanguage(sampleText, 'english');
    const dict = safeDictionary(language);

    // 4. Chunk
    const built = chunkBlocks(blocks, doc.title);
    const tokenCount = built.reduce((n, c) => n + c.tokenCount, 0);

    // 5. Embed — no-op in keyword-only mode.

    // 6. Index: swap chunks atomically.
    await db.transaction(async (tx) => {
      await tx.delete(chunks).where(eq(chunks.documentId, documentId));
      if (built.length > 0) {
        await insertChunks(tx, doc.workspaceId, documentId, built, dict);
      }
      await tx
        .update(documents)
        .set({
          status: 'ready',
          error: null,
          language: dict,
          pageCount: parsed.pageCount ?? doc.pageCount,
          chunkCount: built.length,
          tokenCount,
          processedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(documents.id, documentId));
    });

    return { status: 'ready', chunkCount: built.length, tokenCount };
  } catch (e) {
    const code = e instanceof ParseError ? e.code : 'parse_failed';
    const message = (e as Error).message;
    await db
      .update(documents)
      .set({ status: 'failed', error: `${code}: ${message}`, updatedAt: new Date() })
      .where(eq(documents.id, documentId));
    return { status: 'failed', chunkCount: 0, tokenCount: 0, error: `${code}: ${message}` };
  }
}

/** Insert chunks with a computed tsvector (heading path weighted). */
async function insertChunks(
  tx: DbExecutor,
  workspaceId: string,
  documentId: string,
  built: BuiltChunk[],
  dict: string,
): Promise<void> {
  for (const c of built) {
    const indexText = c.headingPath ? `${c.headingPath}\n${c.text}` : c.text;
    await tx.insert(chunks).values({
      documentId,
      workspaceId,
      chunkIndex: c.chunkIndex,
      text: c.text,
      headingPath: c.headingPath,
      pageFrom: c.pageFrom,
      pageTo: c.pageTo,
      sheetName: c.sheetName,
      rowFrom: c.rowFrom,
      rowTo: c.rowTo,
      tokenCount: c.tokenCount,
      contentHash: sha(c.text),
      tsv: sql`to_tsvector(${dict}::regconfig, ${indexText})`,
    });
  }
}
