import type { ParseResult, Block } from '../types.js';

/** Plain-text parser: split into paragraphs on blank lines (spec §5.1). */
export function parseText(buffer: Buffer): ParseResult {
  const text = buffer.toString('utf8');
  const blocks: Block[] = text
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => ({ type: 'paragraph' as const, text: p }));
  return { blocks, empty: blocks.length === 0 };
}
