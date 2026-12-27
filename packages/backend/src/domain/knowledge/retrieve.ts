import { sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { safeDictionary } from './language.js';
import { fuse, type Candidate, type FusedResult } from './fusion.js';

const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'of', 'to', 'in', 'on', 'for', 'is', 'are',
  'was', 'were', 'be', 'by', 'at', 'it', 'as', 'with', 'that', 'this', 'from',
]);

export interface PreparedQuery {
  text: string;
  terms: string[];
  error?: 'query_too_short';
}

/**
 * Query preparation (spec §6.2): trim, cap length, drop full-text operators,
 * lowercase, remove stopwords and tiny tokens. A query with no usable term is
 * rejected as `query_too_short`.
 */
export function prepareQuery(raw: string): PreparedQuery {
  const text = (raw ?? '').trim().slice(0, 300);
  const cleaned = text
    .toLowerCase()
    // Strip MySQL boolean-mode operators and punctuation that could inject
    // syntax (+ - > < ( ) ~ * " @ & | ! : ').
    .replace(/[&|!():*"'<>+\-~@]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const terms = cleaned
    .split(' ')
    .filter((t) => t.length >= 2 && !STOPWORDS.has(t));
  if (terms.length === 0) return { text, terms: [], error: 'query_too_short' };
  return { text, terms };
}

export interface RetrievalSettings {
  searchLimit: number;
  excerptChars: number;
  minRelativeScore: number;
}

export interface RetrievalHit {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  headingPath: string | null;
  excerpt: string;
  score: number;
  page: number | null;
  sheet: string | null;
  rowFrom: number | null;
  rowTo: number | null;
  sourceUrl: string | null;
}

export interface RetrievalResult {
  decision: 'ok' | 'none';
  hits: RetrievalHit[];
  /** A short hint when nothing was found (shown to the model, not the visitor). */
  hint?: string;
  error?: 'query_too_short';
}

interface Row {
  chunk_id: string;
  document_id: string;
  chunk_index: number;
  raw_score: number;
  text: string;
  heading_path: string | null;
  page_from: number | null;
  sheet_name: string | null;
  row_from: number | null;
  row_to: number | null;
  title: string;
  source_url: string | null;
}

/**
 * Keyword retrieval (spec §6). Candidate search is MySQL full-text only
 * (`MATCH … AGAINST` in boolean mode against the FULLTEXT index on
 * `chunks.text`), filtered to published, ready documents in this workspace;
 * results are fused, floored, neighbour-merged, capped per document and cut to
 * the limit. Note: InnoDB's default minimum token size is 3, so one- and
 * two-character terms are not indexed.
 */
export async function retrieve(
  db: Database,
  params: {
    workspaceId: string;
    query: string;
    collectionId?: string;
    settings: RetrievalSettings;
  },
): Promise<RetrievalResult> {
  const prepared = prepareQuery(params.query);
  if (prepared.error) {
    return { decision: 'none', hits: [], error: prepared.error, hint: 'The query was too short.' };
  }

  // Space-separated terms in boolean mode are OR by default (stopwords and
  // operators already stripped): recall from any-term match, precision from the
  // MATCH relevance score ordering + the relative floor.
  const q = prepared.terms.join(' ');
  const collectionFilter = params.collectionId
    ? sql`and d.collection_id = ${params.collectionId}`
    : sql``;

  // MySQL FULLTEXT relevance against chunks.text. Top 30 candidates.
  const [rows] = (await db.execute(sql`
    select
      c.id            as chunk_id,
      c.document_id   as document_id,
      c.chunk_index   as chunk_index,
      match(c.text) against(${q} in boolean mode) as raw_score,
      c.text          as text,
      c.heading_path  as heading_path,
      c.page_from     as page_from,
      c.sheet_name    as sheet_name,
      c.row_from      as row_from,
      c.row_to        as row_to,
      d.title         as title,
      d.source_url    as source_url
    from chunks c
    join documents d on d.id = c.document_id
    where c.workspace_id = ${params.workspaceId}
      and d.status = 'ready'
      and d.is_published = true
      ${collectionFilter}
      and match(c.text) against(${q} in boolean mode)
    order by raw_score desc
    limit 30
  `)) as unknown as [Row[], unknown];

  if (rows.length === 0) {
    return { decision: 'none', hits: [], hint: 'No matching passages were found in the knowledge base.' };
  }

  const candidates: Candidate[] = rows.map((r) => ({
    chunkId: r.chunk_id,
    documentId: r.document_id,
    chunkIndex: r.chunk_index,
    rawScore: Number(r.raw_score),
  }));

  const { results, decision } = fuse(candidates, {
    minRelativeScore: params.settings.minRelativeScore,
    perDocLimit: 2,
    limit: params.settings.searchLimit,
  });

  if (decision === 'none') {
    return { decision: 'none', hits: [], hint: 'No sufficiently relevant passages were found.' };
  }

  const rowById = new Map(rows.map((r) => [r.chunk_id, r]));
  const hits: RetrievalHit[] = results.map((res: FusedResult) => {
    const r = rowById.get(res.chunkId)!;
    return {
      chunkId: res.chunkId,
      documentId: res.documentId,
      documentTitle: r.title,
      headingPath: r.heading_path,
      excerpt: excerpt(r.text, prepared.terms, params.settings.excerptChars),
      score: Number(res.score.toFixed(4)),
      page: r.page_from,
      sheet: r.sheet_name,
      rowFrom: r.row_from,
      rowTo: r.row_to,
      sourceUrl: r.source_url,
    };
  });

  return { decision, hits };
}

/** Centre an excerpt on the first matching term, capped to `max` chars (§6.4). */
export function excerpt(text: string, terms: string[], max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const lower = clean.toLowerCase();
  let at = -1;
  for (const t of terms) {
    const i = lower.indexOf(t);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  if (at < 0) return clean.slice(0, max).trimEnd() + '…';
  const half = Math.floor(max / 2);
  let start = Math.max(0, at - half);
  const end = Math.min(clean.length, start + max);
  start = Math.max(0, end - max);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < clean.length ? '…' : '';
  return prefix + clean.slice(start, end).trim() + suffix;
}

export interface DocumentSection {
  documentId: string;
  documentTitle: string;
  headingPath: string | null;
  text: string;
  page: number | null;
  truncated: boolean;
}

const SECTION_MAX_CHARS = 6000;
const SECTION_NEIGHBOURS = 2;

/**
 * Read the text around a chunk the model has already seen (spec §6.5). Refuses
 * a chunk id that is not in the session's `seen_chunks`, returns the chunk plus
 * ±2 neighbours from the same document, capped to 6000 chars.
 */
export async function getDocumentSection(
  db: Database,
  params: { workspaceId: string; chunkId: string; seenChunks: string[] },
): Promise<DocumentSection> {
  if (!params.seenChunks.includes(params.chunkId)) {
    throw new Error('chunk_not_seen');
  }
  const [anchorRows] = (await db.execute(sql`
    select c.document_id, c.chunk_index, d.title, d.is_published, d.status
    from chunks c join documents d on d.id = c.document_id
    where c.id = ${params.chunkId} and c.workspace_id = ${params.workspaceId}
    limit 1
  `)) as unknown as [
    {
      document_id: string;
      chunk_index: number;
      title: string;
      is_published: number | boolean;
      status: string;
    }[],
    unknown,
  ];
  const anchor = anchorRows[0];
  if (!anchor || !anchor.is_published || anchor.status !== 'ready') {
    throw new Error('chunk_not_found');
  }

  const lo = anchor.chunk_index - SECTION_NEIGHBOURS;
  const hi = anchor.chunk_index + SECTION_NEIGHBOURS;
  const [neighbourRows] = (await db.execute(sql`
    select c.id, c.chunk_index, c.text, c.heading_path, c.page_from
    from chunks c
    where c.document_id = ${anchor.document_id}
      and c.chunk_index between ${lo} and ${hi}
    order by c.chunk_index asc
  `)) as unknown as [
    {
      id: string;
      chunk_index: number;
      text: string;
      heading_path: string | null;
      page_from: number | null;
    }[],
    unknown,
  ];

  let text = neighbourRows.map((r) => r.text).join('\n\n');
  let truncated = false;
  if (text.length > SECTION_MAX_CHARS) {
    text = text.slice(0, SECTION_MAX_CHARS);
    truncated = true;
  }
  const anchorNeighbour = neighbourRows.find((r) => r.chunk_index === anchor.chunk_index);

  return {
    documentId: anchor.document_id,
    documentTitle: anchor.title,
    headingPath: anchorNeighbour?.heading_path ?? null,
    text,
    page: anchorNeighbour?.page_from ?? null,
    truncated,
  };
}

// Re-export so callers get the dictionary helper from one module.
export { safeDictionary };
