import { createHmac, timingSafeEqual } from 'node:crypto';
import { assertSafeUrl } from '../../lib/ssrf.js';

/**
 * Sign a webhook body (spec §9.2):
 *   X-Orc-Signature: t=<unix>,v1=<hex HMAC-SHA256(secret, t + "." + body)>
 */
export function signWebhook(secret: string, body: string, nowSec?: number): string {
  const t = nowSec ?? Math.floor(Date.now() / 1000);
  const mac = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  return `t=${t},v1=${mac}`;
}

/** Verify a signature (for receivers / tests). Rejects if older than 5 min. */
export function verifyWebhook(
  secret: string,
  body: string,
  header: string,
  nowSec = Math.floor(Date.now() / 1000),
): boolean {
  const parts = Object.fromEntries(
    header.split(',').map((kv) => kv.split('=') as [string, string]),
  );
  const t = Number(parts.t);
  if (!Number.isFinite(t) || Math.abs(nowSec - t) > 300) return false;
  const expected = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  const got = parts.v1 ?? '';
  if (got.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(got), Buffer.from(expected));
}

export interface WebhookCallInput {
  url: string;
  secret: string;
  payload: unknown;
  timeoutMs: number;
  allowHosts?: string[];
}

export interface WebhookCallResult {
  ok: boolean;
  status: number;
  json?: unknown;
  error?: string;
}

/** POST a signed payload to a webhook tool endpoint (spec §9.2). */
export async function callWebhook(input: WebhookCallInput): Promise<WebhookCallResult> {
  await assertSafeUrl(input.url, { allowHosts: input.allowHosts });
  const body = JSON.stringify(input.payload);
  const sig = signWebhook(input.secret, body);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);
  try {
    const res = await fetch(input.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-orc-signature': sig },
      body,
      redirect: 'manual',
      signal: controller.signal,
    });
    const text = await res.text();
    let json: unknown;
    try {
      json = text ? JSON.parse(text) : undefined;
    } catch {
      json = undefined;
    }
    if (res.status < 200 || res.status >= 300 || json === undefined) {
      return { ok: false, status: res.status, error: 'tool_http_error' };
    }
    return { ok: true, status: res.status, json };
  } catch (e) {
    const err = (e as Error).name === 'AbortError' ? 'tool_timeout' : 'tool_exception';
    return { ok: false, status: 0, error: err };
  } finally {
    clearTimeout(timer);
  }
}
