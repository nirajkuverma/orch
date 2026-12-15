import type { Block, BuiltChunk } from './types.js';

export const estimateTokens = (text: string): number => Math.ceil(text.length / 4);

const TARGET_TOKENS = 450;
const MAX_TOKENS = 800;
const OVERLAP_TOKENS = 60;
const OVERLAP_CHARS = OVERLAP_TOKENS * 4;
const TINY_DOC_TOKENS = 120;
const MAX_ROWS_PER_CHUNK = 20;

interface Unit {
  text: string;
  page?: number;
  sheet?: string;
  rowFrom?: number;
  rowTo?: number;
  isRow: boolean;
  headingPath: string;
}

/** Split an oversized prose block into sentence-sized sub-units. */
function splitProse(text: string): string[] {
  if (estimateTokens(text) <= MAX_TOKENS) return [text];
  const sentences = text.match(/[^.!?]+[.!?]+|\S[^.!?]*$/g) ?? [text];
  const out: string[] = [];
  let cur = '';
  for (const s of sentences) {
    if (estimateTokens(cur + s) > MAX_TOKENS && cur) {
      out.push(cur.trim());
      cur = '';
    }
    cur += s;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/**
 * Chunk cleaned blocks (spec §5.5): respect structure before size. Headings
 * build a breadcrumb path; prose targets ~450 tokens (max 800) with ~60-token
 * overlap within a section; spreadsheet/table rows group up to 20 rows; a tiny
 * document becomes a single chunk.
 */
export function chunkBlocks(blocks: Block[], title: string): BuiltChunk[] {
  // Build units with a running heading path.
  const headingStack: { level: number; text: string }[] = [];
  const units: Unit[] = [];

  for (const b of blocks) {
    if (b.type === 'heading') {
      const level = b.level ?? 1;
      while (headingStack.length && headingStack[headingStack.length - 1]!.level >= level) {
        headingStack.pop();
      }
      headingStack.push({ level, text: b.text });
      continue;
    }
    const headingPath = headingStack.map((h) => h.text).join(' > ');
    const isRow = b.type === 'row';
    if (isRow) {
      units.push({
        text: b.text,
        sheet: b.sheet,
        rowFrom: b.rowFrom,
        rowTo: b.rowTo,
        isRow: true,
        headingPath,
      });
    } else {
      for (const piece of splitProse(b.text)) {
        units.push({ text: piece, page: b.page, isRow: false, headingPath });
      }
    }
  }

  // Tiny document → one chunk.
  const totalTokens = units.reduce((n, u) => n + estimateTokens(u.text), 0);
  if (totalTokens > 0 && totalTokens <= TINY_DOC_TOKENS) {
    const u0 = units[0]!;
    return [
      {
        chunkIndex: 0,
        text: units.map((u) => u.text).join('\n'),
        headingPath: u0.headingPath || undefined,
        pageFrom: minDef(units.map((u) => u.page)),
        pageTo: maxDef(units.map((u) => u.page)),
        sheetName: u0.sheet,
        rowFrom: minDef(units.map((u) => u.rowFrom)),
        rowTo: maxDef(units.map((u) => u.rowTo)),
        tokenCount: totalTokens,
      },
    ];
  }

  const chunks: BuiltChunk[] = [];
  let buf: Unit[] = [];
  let bufTokens = 0;
  let rowCount = 0;
  let idx = 0;
  let prevSection = '';
  let prevText = '';

  const flush = (): void => {
    if (buf.length === 0) return;
    const first = buf[0]!;
    const body = buf.map((u) => u.text).join(first.isRow ? '\n' : ' ');
    // Overlap: prepend a tail of the previous chunk within the same section.
    const overlapPrefix =
      !first.isRow && prevSection === first.headingPath && prevText
        ? prevText.slice(-OVERLAP_CHARS) + ' '
        : '';
    const text = (overlapPrefix + body).trim();
    chunks.push({
      chunkIndex: idx++,
      text,
      headingPath: first.headingPath || undefined,
      pageFrom: minDef(buf.map((u) => u.page)),
      pageTo: maxDef(buf.map((u) => u.page)),
      sheetName: first.sheet,
      rowFrom: minDef(buf.map((u) => u.rowFrom)),
      rowTo: maxDef(buf.map((u) => u.rowTo)),
      tokenCount: estimateTokens(text),
    });
    prevSection = first.headingPath;
    prevText = body;
    buf = [];
    bufTokens = 0;
    rowCount = 0;
  };

  let currentSection = units[0]?.headingPath ?? '';
  for (const u of units) {
    const tokens = estimateTokens(u.text);
    const sectionChanged = u.headingPath !== currentSection;
    const rowLimitHit = u.isRow && rowCount >= MAX_ROWS_PER_CHUNK;
    const sizeLimitHit = bufTokens > 0 && bufTokens + tokens > (u.isRow ? 500 : TARGET_TOKENS);

    if ((sectionChanged || rowLimitHit || sizeLimitHit) && buf.length > 0) {
      flush();
    }
    currentSection = u.headingPath;
    buf.push(u);
    bufTokens += tokens;
    if (u.isRow) rowCount++;
    // Hard max guard.
    if (bufTokens >= MAX_TOKENS) flush();
  }
  flush();

  // Prefix each chunk's indexed text with the title + heading path context.
  void title;
  return chunks;
}

function minDef(xs: (number | undefined)[]): number | undefined {
  const defined = xs.filter((x): x is number => x !== undefined);
  return defined.length ? Math.min(...defined) : undefined;
}
function maxDef(xs: (number | undefined)[]): number | undefined {
  const defined = xs.filter((x): x is number => x !== undefined);
  return defined.length ? Math.max(...defined) : undefined;
}
