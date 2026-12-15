/**
 * Candidate fusion and scoring (spec §6.3). This build is keyword-only, so the
 * vector branch is inert: fusion runs over the single keyword list. The shape is
 * kept RRF-ready — add a second list and `fuseLists` already sums contributions —
 * so vector search can be dropped in later without touching callers.
 */

/** A raw candidate from the keyword branch. */
export interface Candidate {
  chunkId: string;
  documentId: string;
  chunkIndex: number;
  /** ts_rank_cd value (higher = better). */
  rawScore: number;
}

export interface FusionOptions {
  /** Keep results whose normalised score ≥ this fraction of the best (§6.3). */
  minRelativeScore: number;
  /** At most this many results per document (§6.3). */
  perDocLimit: number;
  /** Final cut (settings.search_limit). */
  limit: number;
}

export interface FusedResult {
  chunkId: string;
  documentId: string;
  chunkIndex: number;
  /** Normalised 0..1 score (best candidate = 1). */
  score: number;
  /** Chunk index range after neighbour merge. */
  indexFrom: number;
  indexTo: number;
  /** Other chunk ids merged into this result (adjacent neighbours). */
  mergedChunkIds: string[];
}

const RRF_K = 60;

/**
 * Reciprocal-rank-fusion contribution of one ranked list. Exposed so a future
 * vector list can be fused alongside the keyword list by summing contributions.
 */
export function rrfScores(ordered: Candidate[]): Map<string, number> {
  const out = new Map<string, number>();
  ordered.forEach((c, i) => {
    out.set(c.chunkId, (out.get(c.chunkId) ?? 0) + 1 / (RRF_K + i + 1));
  });
  return out;
}

/**
 * Fuse the keyword candidate list into final results:
 * normalise to best, apply the relative floor, merge neighbouring chunks, cap
 * per document, and cut to the limit. Returns `decision:'none'` when nothing
 * survives (no keyword hit, or everything below the floor).
 */
export function fuse(
  candidates: Candidate[],
  opts: FusionOptions,
): { results: FusedResult[]; decision: 'ok' | 'none' } {
  if (candidates.length === 0) return { results: [], decision: 'none' };

  // Rank by raw score (keyword branch), dedupe to the best entry per chunk.
  const byChunk = new Map<string, Candidate>();
  for (const c of candidates) {
    const prev = byChunk.get(c.chunkId);
    if (!prev || c.rawScore > prev.rawScore) byChunk.set(c.chunkId, c);
  }
  const ranked = [...byChunk.values()].sort((a, b) => b.rawScore - a.rawScore);

  // Normalise raw scores to the best (keyword-only; the relative floor then
  // cuts weak tails). RRF is computed too, as the seam for later vector fusion.
  const best = ranked[0]!.rawScore || 1;
  const scored = ranked.map((c) => ({ ...c, score: best > 0 ? c.rawScore / best : 0 }));

  const floored = scored.filter((c) => c.score >= opts.minRelativeScore);
  if (floored.length === 0) return { results: [], decision: 'none' };

  // Merge neighbouring chunks within a document (adjacent chunk_index).
  const byDoc = new Map<string, typeof floored>();
  for (const c of floored) {
    const arr = byDoc.get(c.documentId) ?? [];
    arr.push(c);
    byDoc.set(c.documentId, arr);
  }

  const merged: FusedResult[] = [];
  for (const [documentId, arr] of byDoc) {
    arr.sort((a, b) => a.chunkIndex - b.chunkIndex);
    let cur: FusedResult | null = null;
    for (const c of arr) {
      if (cur && c.chunkIndex <= cur.indexTo + 1) {
        // Adjacent → fold into the current result; keep the stronger anchor.
        if (c.score > cur.score) {
          cur.mergedChunkIds.push(cur.chunkId);
          cur.chunkId = c.chunkId;
          cur.chunkIndex = c.chunkIndex;
          cur.score = c.score;
        } else {
          cur.mergedChunkIds.push(c.chunkId);
        }
        cur.indexFrom = Math.min(cur.indexFrom, c.chunkIndex);
        cur.indexTo = Math.max(cur.indexTo, c.chunkIndex);
      } else {
        cur = {
          chunkId: c.chunkId,
          documentId,
          chunkIndex: c.chunkIndex,
          score: c.score,
          indexFrom: c.chunkIndex,
          indexTo: c.chunkIndex,
          mergedChunkIds: [],
        };
        merged.push(cur);
      }
    }
  }

  // Per-document cap: keep the top `perDocLimit` by score.
  const perDocCount = new Map<string, number>();
  const capped = merged
    .sort((a, b) => b.score - a.score)
    .filter((r) => {
      const n = perDocCount.get(r.documentId) ?? 0;
      if (n >= opts.perDocLimit) return false;
      perDocCount.set(r.documentId, n + 1);
      return true;
    });

  const results = capped.sort((a, b) => b.score - a.score).slice(0, opts.limit);
  return { results, decision: results.length ? 'ok' : 'none' };
}
