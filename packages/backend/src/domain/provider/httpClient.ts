import { assertSafeUrl } from '../../lib/ssrf.js';

export interface SendRequest {
  method: string;
  url: string;
  headers: Record<string, string>;
  body?: string;
  /** Wall-clock timeout in seconds (clamped 5..120). */
  timeoutSeconds: number;
  allowHosts?: string[];
}

export interface SendResult {
  httpStatus: number;
  latencyMs: number;
  json?: unknown;
  rawText: string;
  networkError?: string;
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

function clamp(n: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, n));
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * Perform an outbound provider request (spec §7.5):
 * - SSRF guard, TLS on, no redirects.
 * - timeout = clamp(seconds, 5, 120).
 * - retry up to 3 times on 429/5xx/network; backoff 400ms × attempt²; honour
 *   Retry-After; never retry other 4xx.
 * - a 2xx with a non-JSON body is an error.
 */
export async function sendProviderRequest(req: SendRequest): Promise<SendResult> {
  const timeoutMs = clamp(req.timeoutSeconds, 5, 120) * 1000;
  let attempt = 0;
  let last: SendResult | null = null;

  while (attempt < 4) {
    attempt++;
    await assertSafeUrl(req.url, { allowHosts: req.allowHosts });

    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(req.url, {
        method: req.method,
        headers: req.headers,
        body: req.method === 'GET' ? undefined : req.body,
        redirect: 'manual',
        signal: controller.signal,
      });
      const latencyMs = Date.now() - started;
      const rawText = await res.text();

      // No redirects allowed.
      if (res.status >= 300 && res.status < 400) {
        last = { httpStatus: res.status, latencyMs, rawText, networkError: 'redirect_refused' };
        return last;
      }

      if (RETRYABLE_STATUS.has(res.status) && attempt < 4) {
        const retryAfter = Number(res.headers.get('retry-after'));
        const backoff = Number.isFinite(retryAfter) && retryAfter > 0
          ? retryAfter * 1000
          : 400 * attempt * attempt;
        await sleep(backoff);
        continue;
      }

      let json: unknown;
      try {
        json = rawText ? JSON.parse(rawText) : undefined;
      } catch {
        json = undefined;
      }
      // A 2xx with a non-JSON body is an error.
      if (res.status >= 200 && res.status < 300 && json === undefined) {
        return { httpStatus: res.status, latencyMs, rawText, networkError: 'non_json_body' };
      }
      return { httpStatus: res.status, latencyMs, rawText, json };
    } catch (e) {
      const latencyMs = Date.now() - started;
      const msg = (e as Error).name === 'AbortError' ? 'timeout' : (e as Error).message;
      last = { httpStatus: 0, latencyMs, rawText: '', networkError: msg };
      if (attempt < 4) {
        await sleep(400 * attempt * attempt);
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }
  return last ?? { httpStatus: 0, latencyMs: 0, rawText: '', networkError: 'unknown' };
}
