import { describe, it, expect, beforeAll } from 'vitest';
import { getHarness, getStorage, type Harness } from './harness.js';
import { users } from '../src/db/schema.js';
import { insertReturning } from '../src/db/returning.js';
import { hashPassword } from '../src/domain/auth/passwords.js';
import { KnowledgeService, type EnqueueIngest } from '../src/domain/knowledge/service.js';
import { ingestDocument } from '../src/domain/knowledge/ingest.js';
import {
  makeTextPdf,
  makeEncryptedPdf,
  makeDocx,
  makeXlsx,
  makeMarkdown,
  makeText,
} from './fixtures.js';

let h: Harness;
let wsId: string;
let knowledge: KnowledgeService;
let enqueued: { documentId: string }[] = [];

const enqueue: EnqueueIngest = async (data) => {
  enqueued.push({ documentId: data.documentId });
};

/** Upload then run the pipeline synchronously (the worker would do the same). */
async function ingestUpload(input: Parameters<KnowledgeService['upload']>[1]): Promise<{
  documentId: string;
  duplicate: boolean;
  status: string;
}> {
  const res = await knowledge.upload(wsId, input);
  if (res.duplicate) return { ...res, status: 'duplicate' };
  const out = await ingestDocument(h.db, res.documentId);
  return { ...res, status: out.status };
}

beforeAll(async () => {
  h = await getHarness();
  await getStorage();
  const u = await insertReturning(h.db, users, {
    email: 'm3@example.com',
    name: 'm3',
    passwordHash: await hashPassword('password12345'),
  });
  const ws = await h.services.workspaces.create({
    name: 'Knowledge',
    slug: `knowledge-${Date.now()}`,
    ownerUserId: u!.id,
  });
  wsId = ws.id;
  knowledge = new KnowledgeService(h.db, enqueue);
});

describe('M3 — knowledge ingestion', () => {
  it('ACCEPTANCE: a fixture set (PDF, DOCX w/ table, XLSX 2 sheets, MD, TXT) reaches ready', async () => {
    const pdf = await ingestUpload({
      filename: 'plans.pdf',
      mimeType: 'application/pdf',
      buffer: makeTextPdf([
        'The Business plan costs ninety nine dollars per month and includes ten seats.',
        'The Enterprise plan costs two hundred ninety nine dollars per month for one hundred seats.',
      ]),
    });
    expect(pdf.status).toBe('ready');
    const pdfChunks = await knowledge.chunksOf(wsId, pdf.documentId);
    expect(pdfChunks.length).toBeGreaterThan(0);
    // Page locations preserved: the chunk range spans both pages.
    const pageFroms = pdfChunks.map((c) => c.pageFrom ?? 0);
    const pageTos = pdfChunks.map((c) => c.pageTo ?? 0);
    expect(Math.min(...pageFroms)).toBe(1);
    expect(Math.max(...pageTos)).toBe(2);

    const docx = await ingestUpload({
      filename: 'policy.docx',
      mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      buffer: makeDocx(),
    });
    expect(docx.status).toBe('ready');
    const docxChunks = await knowledge.chunksOf(wsId, docx.documentId);
    const docxText = docxChunks.map((c) => c.text).join('\n');
    expect(docxText).toContain('Business');
    expect(docxText).toContain('99 USD per month');

    const xlsx = await ingestUpload({
      filename: 'prices.xlsx',
      mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      buffer: makeXlsx(),
    });
    expect(xlsx.status).toBe('ready');
    const xlsxChunks = await knowledge.chunksOf(wsId, xlsx.documentId);
    const sheetNames = new Set(xlsxChunks.map((c) => c.sheetName));
    expect(sheetNames.has('Plans')).toBe(true);
    expect(sheetNames.has('Regions')).toBe(true);
    // Row locations preserved.
    expect(xlsxChunks.every((c) => c.sheetName === null || (c.rowFrom ?? 0) >= 2)).toBe(true);

    const md = await ingestUpload({
      filename: 'support.md',
      mimeType: 'text/markdown',
      buffer: makeMarkdown(),
    });
    expect(md.status).toBe('ready');

    const txt = await ingestUpload({
      filename: 'readme.txt',
      mimeType: 'text/plain',
      buffer: makeText(),
    });
    expect(txt.status).toBe('ready');
  });

  it('ACCEPTANCE: identical re-upload returns duplicate:true and enqueues no job', async () => {
    const buffer = Buffer.from('# Unique Dedup Doc\n\nContent used only by the dedup test.\n', 'utf8');
    enqueued = [];
    const first = await knowledge.upload(wsId, {
      filename: 'dupe.md',
      mimeType: 'text/markdown',
      buffer,
    });
    expect(first.duplicate).toBe(false);
    expect(enqueued).toHaveLength(1);

    enqueued = [];
    const second = await knowledge.upload(wsId, {
      filename: 'dupe-again.md',
      mimeType: 'text/markdown',
      buffer,
    });
    expect(second.duplicate).toBe(true);
    expect(second.documentId).toBe(first.documentId);
    expect(enqueued).toHaveLength(0);
  });

  it('ACCEPTANCE: replace keeps old chunks until the new version is ready', async () => {
    const up = await knowledge.upload(wsId, {
      filename: 'faq.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('# FAQ\n\nThe original answer mentions zebras clearly.\n', 'utf8'),
    });
    await ingestDocument(h.db, up.documentId);
    const before = await knowledge.chunksOf(wsId, up.documentId);
    expect(before.map((c) => c.text).join(' ')).toContain('zebras');

    await knowledge.replace(wsId, up.documentId, {
      filename: 'faq.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from('# FAQ\n\nThe replacement answer mentions giraffes clearly.\n', 'utf8'),
    });
    // Immediately after replace (before re-ingest) the old chunks are still there.
    const during = await knowledge.chunksOf(wsId, up.documentId);
    expect(during.map((c) => c.text).join(' ')).toContain('zebras');
    const doc = await knowledge.get(wsId, up.documentId);
    expect(doc?.status).toBe('uploaded');

    // Re-ingest swaps atomically.
    await ingestDocument(h.db, up.documentId);
    const after = await knowledge.chunksOf(wsId, up.documentId);
    const text = after.map((c) => c.text).join(' ');
    expect(text).toContain('giraffes');
    expect(text).not.toContain('zebras');
  });

  it('ACCEPTANCE: an encrypted PDF fails readably and is not retried', async () => {
    const up = await knowledge.upload(wsId, {
      filename: 'locked.pdf',
      mimeType: 'application/pdf',
      buffer: makeEncryptedPdf('secret'),
    });
    const out = await ingestDocument(h.db, up.documentId);
    expect(out.status).toBe('failed');
    expect(out.error).toMatch(/encrypt/i);

    const doc = await knowledge.get(wsId, up.documentId);
    expect(doc?.status).toBe('failed');
    expect(doc?.error).toMatch(/encrypt/i);

    // The worker treats this class of error as permanent (no retry / throw).
    const permanent = /parse_failed|unsupported_type|encrypted|no_text/.test(out.error ?? '');
    expect(permanent).toBe(true);
  });

  it('rejects an oversized upload before storing it', async () => {
    await h.services.settings.patch(wsId, { max_upload_mb: 1 });
    const big = Buffer.alloc(2 * 1024 * 1024, 0x41);
    await expect(
      knowledge.upload(wsId, { filename: 'big.txt', mimeType: 'text/plain', buffer: big }),
    ).rejects.toMatchObject({ code: 'file_too_large' });
    await h.services.settings.patch(wsId, { max_upload_mb: 25 });
  });
});
