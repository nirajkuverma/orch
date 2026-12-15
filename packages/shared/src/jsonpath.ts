/**
 * A small, safe JSON-path dialect for provider response mapping (spec §7.4).
 *
 * Supported:
 *   - dotted keys:            a.b.c
 *   - numeric index:          a[0].b
 *   - wildcard:               a[*].b   (returns the first non-undefined match
 *                                        for scalar fields; arrays flatten)
 *   - equality filter:        a[type=="output_text"].text
 *
 * It MUST NOT evaluate code. Parsing is a hand-written tokenizer; there is no
 * use of eval, Function, or any dynamic code path.
 */

type Segment =
  | { kind: 'key'; name: string }
  | { kind: 'index'; index: number }
  | { kind: 'wildcard' }
  | { kind: 'filter'; field: string; value: string | number | boolean };

const SEGMENT_RE =
  /([a-zA-Z_$][a-zA-Z0-9_$]*)|\[(\*|-?\d+|[a-zA-Z_$][a-zA-Z0-9_$]*\s*==\s*(?:"[^"]*"|'[^']*'|-?\d+(?:\.\d+)?|true|false))\]/g;

function parseFilterValue(raw: string): string | number | boolean {
  const t = raw.trim();
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  if (
    (t.startsWith('"') && t.endsWith('"')) ||
    (t.startsWith("'") && t.endsWith("'"))
  ) {
    return t.slice(1, -1);
  }
  return t;
}

export function parsePath(path: string): Segment[] {
  const segments: Segment[] = [];
  let lastIndex = 0;
  for (const m of path.matchAll(SEGMENT_RE)) {
    // Guard against gibberish between tokens (anything other than . or [])
    const gap = path.slice(lastIndex, m.index).replace(/[.\s]/g, '');
    if (gap !== '') {
      throw new Error(`Invalid path segment near "${gap}" in "${path}"`);
    }
    lastIndex = m.index! + m[0].length;

    if (m[1] !== undefined) {
      segments.push({ kind: 'key', name: m[1] });
    } else if (m[2] !== undefined) {
      const inner = m[2];
      if (inner === '*') {
        segments.push({ kind: 'wildcard' });
      } else if (/^-?\d+$/.test(inner)) {
        segments.push({ kind: 'index', index: Number(inner) });
      } else {
        const [field, rawValue] = inner.split('==');
        segments.push({
          kind: 'filter',
          field: field!.trim(),
          value: parseFilterValue(rawValue!),
        });
      }
    }
  }
  const tail = path.slice(lastIndex).replace(/[.\s]/g, '');
  if (tail !== '') {
    throw new Error(`Invalid trailing path "${tail}" in "${path}"`);
  }
  return segments;
}

function stepInto(current: unknown[], seg: Segment): unknown[] {
  const out: unknown[] = [];
  for (const node of current) {
    if (node === undefined || node === null) continue;
    switch (seg.kind) {
      case 'key': {
        if (typeof node === 'object' && !Array.isArray(node)) {
          const v = (node as Record<string, unknown>)[seg.name];
          if (v !== undefined) out.push(v);
        }
        break;
      }
      case 'index': {
        if (Array.isArray(node)) {
          const idx = seg.index < 0 ? node.length + seg.index : seg.index;
          if (idx >= 0 && idx < node.length) out.push(node[idx]);
        }
        break;
      }
      case 'wildcard': {
        if (Array.isArray(node)) out.push(...node);
        else if (typeof node === 'object') out.push(...Object.values(node));
        break;
      }
      case 'filter': {
        const items = Array.isArray(node) ? node : [node];
        for (const item of items) {
          if (item && typeof item === 'object') {
            if ((item as Record<string, unknown>)[seg.field] === seg.value) {
              out.push(item);
            }
          }
        }
        break;
      }
    }
  }
  return out;
}

/** Return all matches for a path. */
export function queryAll(root: unknown, path: string): unknown[] {
  let current: unknown[] = [root];
  for (const seg of parsePath(path)) {
    current = stepInto(current, seg);
    if (current.length === 0) break;
  }
  return current;
}

/** Return the first match, or undefined. */
export function queryOne(root: unknown, path: string): unknown {
  const all = queryAll(root, path);
  return all.length > 0 ? all[0] : undefined;
}

/**
 * Try each path in order; return the first that yields a defined value.
 * Used by response_map where each field accepts a list of candidate paths.
 */
export function queryFirstOf(root: unknown, paths: string[]): unknown {
  for (const p of paths) {
    const v = queryOne(root, p);
    if (v !== undefined && v !== null) return v;
  }
  return undefined;
}
