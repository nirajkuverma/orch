import { describe, it, expect } from 'vitest';
import { fuse, type Candidate } from './fusion.js';

const c = (chunkId: string, documentId: string, chunkIndex: number, rawScore: number): Candidate => ({
  chunkId,
  documentId,
  chunkIndex,
  rawScore,
});

const opts = { minRelativeScore: 0.35, perDocLimit: 2, limit: 5 };

describe('fusion (keyword-only)', () => {
  it('empty candidates → decision none', () => {
    expect(fuse([], opts)).toEqual({ results: [], decision: 'none' });
  });

  it('normalises to the best and applies the relative floor', () => {
    const out = fuse(
      [c('a', 'd1', 0, 1.0), c('b', 'd2', 0, 0.5), c('weak', 'd3', 0, 0.1)],
      opts,
    );
    expect(out.decision).toBe('ok');
    const ids = out.results.map((r) => r.chunkId);
    expect(ids).toContain('a');
    expect(ids).toContain('b');
    expect(ids).not.toContain('weak'); // 0.1/1.0 = 0.1 < 0.35
    expect(out.results[0]!.score).toBe(1);
  });

  it('merges adjacent chunks within a document', () => {
    const out = fuse([c('a', 'd1', 4, 1.0), c('b', 'd1', 5, 0.9)], opts);
    expect(out.results).toHaveLength(1);
    const r = out.results[0]!;
    expect(r.indexFrom).toBe(4);
    expect(r.indexTo).toBe(5);
    expect(r.mergedChunkIds).toContain('b');
    expect(r.chunkId).toBe('a'); // stronger anchor kept
  });

  it('caps results per document at the limit', () => {
    const out = fuse(
      [
        c('a', 'd1', 0, 1.0),
        c('b', 'd1', 10, 0.9),
        c('x', 'd1', 20, 0.8), // 3rd for d1 → dropped
      ],
      opts,
    );
    expect(out.results.filter((r) => r.documentId === 'd1')).toHaveLength(2);
  });

  it('cuts to the search limit', () => {
    const cands = Array.from({ length: 8 }, (_, i) =>
      c(`c${i}`, `doc${i}`, 0, 1 - i * 0.05),
    );
    const out = fuse(cands, { ...opts, limit: 3 });
    expect(out.results).toHaveLength(3);
  });
});
