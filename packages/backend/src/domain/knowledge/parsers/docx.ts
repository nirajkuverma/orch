import mammoth from 'mammoth';
import { parse as parseHtml, HTMLElement } from 'node-html-parser';
import type { ParseResult, Block } from '../types.js';
import { ParseError } from '../types.js';

/**
 * DOCX parser via mammoth → HTML → structural blocks. Keeps heading levels,
 * lists and table rows (spec §5.1).
 */
export async function parseDocx(buffer: Buffer): Promise<ParseResult> {
  let html: string;
  try {
    const result = await mammoth.convertToHtml({ buffer });
    html = result.value;
  } catch (e) {
    throw new ParseError('parse_failed', `Could not read Word document: ${(e as Error).message}`);
  }

  const root = parseHtml(html);
  const blocks: Block[] = [];

  const walk = (el: HTMLElement): void => {
    for (const child of el.childNodes) {
      if (!(child instanceof HTMLElement)) continue;
      const tag = child.rawTagName?.toLowerCase();
      if (tag && /^h[1-6]$/.test(tag)) {
        blocks.push({ type: 'heading', level: Number(tag[1]), text: child.text.trim() });
      } else if (tag === 'p') {
        const text = child.text.trim();
        if (text) blocks.push({ type: 'paragraph', text });
      } else if (tag === 'li') {
        const text = child.text.trim();
        if (text) blocks.push({ type: 'list', text });
      } else if (tag === 'table') {
        for (const tr of child.querySelectorAll('tr')) {
          const cells = tr.querySelectorAll('td,th').map((c) => c.text.trim());
          const text = cells.join(' | ');
          if (text.replace(/\|/g, '').trim()) blocks.push({ type: 'row', text });
        }
      } else {
        walk(child);
      }
    }
  };
  walk(root);

  return { blocks, empty: blocks.length === 0 };
}
