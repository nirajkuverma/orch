import { extractText, getDocumentProxy } from 'unpdf';
import type { ParseResult, Block } from '../types.js';
import { ParseError } from '../types.js';

/**
 * PDF text-layer parser (spec §5.1). Produces paragraph blocks per page with
 * page numbers. Encrypted/corrupt PDFs throw ParseError (never retried). A PDF
 * whose pages have almost no text is flagged `empty` (scanned → needs OCR).
 */
export async function parsePdf(buffer: Buffer): Promise<ParseResult> {
  let pages: string[];
  let totalPages: number;
  try {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));
    const result = await extractText(pdf, { mergePages: false });
    totalPages = result.totalPages;
    pages = Array.isArray(result.text) ? result.text : [result.text];
  } catch (e) {
    const msg = (e as Error).message || 'unknown error';
    if (/password|encrypt/i.test(msg)) {
      throw new ParseError('encrypted', 'The PDF is password-protected or encrypted');
    }
    throw new ParseError('parse_failed', `Could not read PDF: ${msg}`);
  }

  const blocks: Block[] = [];
  let totalChars = 0;
  pages.forEach((pageText, idx) => {
    const page = idx + 1;
    totalChars += pageText.replace(/\s/g, '').length;
    for (const para of pageText.split(/\n\s*\n/)) {
      const text = para.trim();
      if (text) blocks.push({ type: 'paragraph', text, page });
    }
  });

  // Under 20 chars/page on average → effectively no text layer (scanned).
  const empty = totalChars < totalPages * 20;
  return { blocks, pageCount: totalPages, empty };
}
