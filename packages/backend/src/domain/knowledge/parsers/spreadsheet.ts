import * as XLSX from 'xlsx';
import type { ParseResult, Block } from '../types.js';
import { ParseError } from '../types.js';

/**
 * Spreadsheet parser (xlsx/xls/csv): per sheet, a heading block with the sheet
 * name, then one 'row' block per data row rendered as "Col: value; ..." using
 * the header row (spec §5.1, §5.5).
 */
export function parseSpreadsheet(buffer: Buffer): ParseResult {
  let wb: XLSX.WorkBook;
  try {
    wb = XLSX.read(buffer, { type: 'buffer' });
  } catch (e) {
    throw new ParseError('parse_failed', `Could not read spreadsheet: ${(e as Error).message}`);
  }

  const blocks: Block[] = [];
  for (const sheetName of wb.SheetNames) {
    const sheet = wb.Sheets[sheetName];
    if (!sheet) continue;
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, {
      defval: '',
      raw: false,
    });
    if (rows.length === 0) continue;

    blocks.push({ type: 'heading', level: 1, text: sheetName, sheet: sheetName });
    const headers = Object.keys(rows[0]!);
    rows.forEach((row, idx) => {
      const rendered = headers
        .map((h) => `${h}: ${String(row[h] ?? '').trim()}`)
        .filter((s) => !s.endsWith(': '))
        .join('; ');
      if (rendered) {
        blocks.push({
          type: 'row',
          text: rendered,
          sheet: sheetName,
          rowFrom: idx + 2, // +1 for header, +1 for 1-based
          rowTo: idx + 2,
        });
      }
    });
  }

  return { blocks, empty: blocks.length === 0 };
}
