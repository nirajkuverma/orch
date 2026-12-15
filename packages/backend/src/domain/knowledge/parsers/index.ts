import { fileTypeFromBuffer } from 'file-type';
import type { ParseResult } from '../types.js';
import { ParseError } from '../types.js';
import { parseText } from './text.js';
import { parseMarkdown } from './markdown.js';
import { parseSpreadsheet } from './spreadsheet.js';
import { parseDocx } from './docx.js';
import { parsePdf } from './pdf.js';

export type DetectedFormat = 'pdf' | 'docx' | 'xlsx' | 'csv' | 'markdown' | 'text';

const MACRO_MIMES = new Set([
  'application/vnd.ms-excel.sheet.macroEnabled.12',
  'application/vnd.ms-word.document.macroEnabled.12',
]);

/**
 * Detect the real format from magic bytes, not the extension (spec §5.1).
 * Text formats (txt/md/csv) have no magic bytes; they are resolved from the
 * declared mime/extension and a UTF-8 decode check. A binary file whose magic
 * bytes do not match a supported type fails with unsupported_type.
 */
export async function detectFormat(
  buffer: Buffer,
  hint: { mimeType?: string; filename?: string },
): Promise<DetectedFormat> {
  const ft = await fileTypeFromBuffer(buffer);

  if (ft) {
    if (MACRO_MIMES.has(ft.mime) || ft.ext === 'docm' || ft.ext === 'xlsm') {
      throw new ParseError('unsupported_type', 'Macro-enabled Office files are not allowed');
    }
    if (ft.ext === 'exe' || ft.ext === 'zip' || ft.ext === 'gz' || ft.ext === '7z') {
      // Office files are zip-based; file-type reports them as docx/xlsx, not zip.
      throw new ParseError('unsupported_type', `Unsupported file type: ${ft.ext}`);
    }
    if (ft.mime === 'application/pdf') return 'pdf';
    if (ft.mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
      return 'docx';
    }
    if (
      ft.mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
      ft.mime === 'application/vnd.ms-excel'
    ) {
      return 'xlsx';
    }
    throw new ParseError('unsupported_type', `Unsupported file type: ${ft.mime}`);
  }

  // No magic bytes → a text format. Verify it decodes as UTF-8.
  const text = buffer.toString('utf8');
  if (text.includes('�')) {
    throw new ParseError('unsupported_type', 'File is not valid UTF-8 text');
  }
  const ext = (hint.filename?.split('.').pop() ?? '').toLowerCase();
  const mime = hint.mimeType ?? '';
  if (ext === 'md' || ext === 'markdown' || mime === 'text/markdown') return 'markdown';
  if (ext === 'csv' || mime === 'text/csv') return 'csv';
  return 'text';
}

/** Parse a buffer into structural blocks for the given format. */
export async function parseByFormat(
  format: DetectedFormat,
  buffer: Buffer,
): Promise<ParseResult> {
  switch (format) {
    case 'pdf':
      return parsePdf(buffer);
    case 'docx':
      return parseDocx(buffer);
    case 'xlsx':
    case 'csv':
      return parseSpreadsheet(buffer);
    case 'markdown':
      return parseMarkdown(buffer);
    case 'text':
      return parseText(buffer);
  }
}

export { ParseError };
