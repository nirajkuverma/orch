import { queryFirstOf, queryAll, queryOne } from '@orch/shared';
import type { ResponseMap, NormalizedResponse, NormalizedCall } from './types.js';

function toNumber(v: unknown): number | undefined {
  if (typeof v === 'number') return v;
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return undefined;
}

function estimateTokens(text: string): number {
  // 4 chars/token heuristic (spec §5.5 fallback).
  return Math.ceil(text.length / 4);
}

/**
 * Parse a raw provider response body into a NormalizedResponse using the
 * profile's response_map (spec §7.4). Never evaluates code (safe JSON-path).
 */
export function parseResponse(
  map: ResponseMap,
  raw: unknown,
  meta: { httpStatus: number; latencyMs: number },
): NormalizedResponse {
  const errorPaths = map.error ?? ['error.message', 'error', 'message', 'detail'];
  const errorVal = queryFirstOf(raw, errorPaths);
  const error =
    typeof errorVal === 'string'
      ? errorVal
      : errorVal
        ? JSON.stringify(errorVal)
        : undefined;

  const id = queryFirstOf(raw, map.id ?? ['id']);
  const textVal = queryFirstOf(raw, map.text ?? []);
  const text = normalizeText(textVal);

  // Tool calls: the `calls` path points at an array; each element is mapped
  // with the relative call_id / call_name / call_arguments paths.
  const calls: NormalizedCall[] = [];
  const callPaths = map.calls ?? [];
  let callArray: unknown[] = [];
  for (const p of callPaths) {
    const found = queryAll(raw, p);
    if (found.length > 0) {
      // A path may resolve to an array value, or to several array elements.
      callArray = found.length === 1 && Array.isArray(found[0]) ? (found[0] as unknown[]) : found;
      break;
    }
  }
  for (const c of callArray) {
    if (!c || typeof c !== 'object') continue;
    const call_id = String(
      (map.call_id ? queryOne(c, map.call_id) : (c as Record<string, unknown>).id) ?? '',
    );
    const name = String(
      (map.call_name ? queryOne(c, map.call_name) : undefined) ?? '',
    );
    const argsVal = map.call_arguments ? queryOne(c, map.call_arguments) : undefined;
    const argsStr =
      typeof argsVal === 'string' ? argsVal : argsVal ? JSON.stringify(argsVal) : '{}';
    if (name) calls.push({ call_id: call_id || name, name, arguments: argsStr });
  }

  const reasoning = map.reasoning ? queryAll(raw, map.reasoning[0] ?? '') : [];

  let usage_in = toNumber(queryFirstOf(raw, map.usage_in ?? []));
  let usage_out = toNumber(queryFirstOf(raw, map.usage_out ?? []));
  let usage_estimated = false;
  if (usage_in === undefined && usage_out === undefined && text) {
    usage_out = estimateTokens(text);
    usage_in = 0;
    usage_estimated = true;
  }

  return {
    id: id !== undefined ? String(id) : undefined,
    text,
    calls,
    reasoning,
    usage_in,
    usage_out,
    usage_estimated,
    error,
    http_status: meta.httpStatus,
    latency_ms: meta.latencyMs,
    raw,
  };
}

function normalizeText(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v === 'string') return v;
  // Some providers return content as an array of parts.
  if (Array.isArray(v)) {
    const parts = v
      .map((p) =>
        typeof p === 'string'
          ? p
          : p && typeof p === 'object' && 'text' in p
            ? String((p as { text: unknown }).text)
            : '',
      )
      .filter(Boolean);
    return parts.join('');
  }
  return String(v);
}
