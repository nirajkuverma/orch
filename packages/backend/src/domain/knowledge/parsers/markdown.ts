import MarkdownIt from 'markdown-it';
import type { ParseResult, Block } from '../types.js';

const md = new MarkdownIt();

/** Markdown parser → heading/paragraph/list/code/table blocks (spec §5.1). */
export function parseMarkdown(buffer: Buffer): ParseResult {
  const src = buffer.toString('utf8');
  const tokens = md.parse(src, {});
  const blocks: Block[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.type === 'heading_open') {
      const level = Number(t.tag.slice(1)) || 1;
      const inline = tokens[i + 1];
      blocks.push({ type: 'heading', level, text: inline?.content ?? '' });
    } else if (t.type === 'paragraph_open') {
      const inline = tokens[i + 1];
      if (inline?.content) blocks.push({ type: 'paragraph', text: inline.content });
    } else if (t.type === 'fence' || t.type === 'code_block') {
      blocks.push({ type: 'code', text: t.content.trim() });
    } else if (t.type === 'inline' && t.content && blocks.length === 0) {
      blocks.push({ type: 'paragraph', text: t.content });
    }
  }

  // List items: collect inline content inside list_item blocks.
  let inItem = false;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    if (t.type === 'list_item_open') inItem = true;
    else if (t.type === 'list_item_close') inItem = false;
    else if (inItem && t.type === 'inline' && t.content) {
      blocks.push({ type: 'list', text: t.content });
    }
  }

  return { blocks, empty: blocks.length === 0 };
}
