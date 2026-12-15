/** An intermediate structural block produced by a parser (spec §5.3 step 1). */
export interface Block {
  type: 'heading' | 'paragraph' | 'list' | 'table' | 'row' | 'code';
  /** Heading level 1..6 (headings only). */
  level?: number;
  text: string;
  /** Page number (PDF). */
  page?: number;
  /** Sheet name (spreadsheets). */
  sheet?: string;
  /** Row range (spreadsheets / table rows). */
  rowFrom?: number;
  rowTo?: number;
}

export interface ParseResult {
  blocks: Block[];
  pageCount?: number;
  /** True if parsing produced effectively no text (e.g. scanned PDF, no OCR). */
  empty?: boolean;
}

/** A finished chunk ready to index (spec §5.5). */
export interface BuiltChunk {
  chunkIndex: number;
  text: string;
  headingPath?: string;
  pageFrom?: number;
  pageTo?: number;
  sheetName?: string;
  rowFrom?: number;
  rowTo?: number;
  tokenCount: number;
}

/** A parse error that must not be retried (spec §5.1). */
export class ParseError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'ParseError';
    this.code = code;
  }
}
