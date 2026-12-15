import type { Block } from './types.js';

const SMART_QUOTES: Record<string, string> = {
  '‘': "'",
  '’': "'",
  '“': '"',
  '”': '"',
  '–': '-',
  '—': '-',
  ' ': ' ',
};

/** Normalize one text run (spec §5.4). */
export function normalizeText(input: string): string {
  let s = input.normalize('NFC');
  s = s.replace(/[‘’“”–— ]/g, (c) => SMART_QUOTES[c] ?? c);
  // Strip any HTML/script remnants.
  s = s.replace(/<[^>]+>/g, ' ');
  // Rejoin words hyphenated across line breaks.
  s = s.replace(/(\w)-\s*\n\s*(\w)/g, '$1$2');
  // Join intra-paragraph line breaks, then collapse whitespace.
  s = s.replace(/\s*\n\s*/g, ' ').replace(/[ \t]{2,}/g, ' ').trim();
  return s;
}

function isNoise(text: string): boolean {
  if (/^\s*$/.test(text)) return true;
  if (/^\d{1,4}$/.test(text.trim())) return true; // page-number-only
  if (/^page\s+\d+(\s+of\s+\d+)?$/i.test(text.trim())) return true;
  if (/\.{3,}\s*\d+\s*$/.test(text.trim())) return true; // ToC dot-leader line
  return false;
}

export interface CleanResult {
  blocks: Block[];
  truncated: boolean;
}

/**
 * Clean parsed blocks (spec §5.4): normalize text, drop page-number/ToC noise,
 * remove repeated headers/footers (same text on >50% of pages), and cap total
 * extracted characters.
 */
export function cleanBlocks(
  blocks: Block[],
  opts: { maxDocumentChars?: number } = {},
): CleanResult {
  const maxChars = opts.maxDocumentChars ?? 2_000_000;

  // Normalize text first.
  let cleaned = blocks
    .map((b) => ({ ...b, text: normalizeText(b.text) }))
    .filter((b) => b.text && !isNoise(b.text));

  // Remove repeated headers/footers across pages.
  const pages = new Set(cleaned.filter((b) => b.page).map((b) => b.page));
  if (pages.size >= 4) {
    const counts = new Map<string, Set<number>>();
    for (const b of cleaned) {
      if (b.page && b.text.length <= 80) {
        const key = b.text;
        const set = counts.get(key) ?? new Set<number>();
        set.add(b.page);
        counts.set(key, set);
      }
    }
    const repeated = new Set<string>();
    for (const [text, pageSet] of counts) {
      if (pageSet.size > pages.size * 0.5) repeated.add(text);
    }
    if (repeated.size > 0) {
      cleaned = cleaned.filter((b) => !(b.text.length <= 80 && repeated.has(b.text)));
    }
  }

  // Cap total characters.
  let total = 0;
  let truncated = false;
  const capped: Block[] = [];
  for (const b of cleaned) {
    if (total + b.text.length > maxChars) {
      truncated = true;
      break;
    }
    total += b.text.length;
    capped.push(b);
  }

  return { blocks: capped, truncated };
}
