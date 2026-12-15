import { lookup } from 'node:dns/promises';
import ipaddr from 'ipaddr.js';
import { AppError } from '@orch/shared';
import { loadEnv } from '../config/env.js';

/**
 * SSRF guard (spec §7.5). Resolve the host and refuse private, loopback,
 * link-local, unique-local and metadata addresses unless the operator allows
 * them via PROVIDER_PRIVATE_HOST_ALLOWLIST (or a per-workspace host allowlist).
 *
 * Also enforces HTTPS and rejects non-http(s) schemes.
 */

const BLOCKED_RANGES = new Set([
  'private',
  'loopback',
  'linkLocal',
  'uniqueLocal',
  'unspecified',
  'reserved',
  'carrierGradeNat',
  'broadcast',
]);

export class SsrfError extends AppError {
  constructor(message: string) {
    super('ssrf_blocked', message, { status: 400 });
  }
}

function hostAllowed(host: string, extraAllow: string[]): boolean {
  const env = loadEnv();
  const allow = [...env.PROVIDER_PRIVATE_HOST_ALLOWLIST, ...extraAllow].map((s) =>
    s.toLowerCase(),
  );
  return allow.includes(host.toLowerCase());
}

function assertPublicIp(addr: string): void {
  let parsed: ipaddr.IPv4 | ipaddr.IPv6;
  try {
    parsed = ipaddr.parse(addr);
  } catch {
    throw new SsrfError(`Unparseable address: ${addr}`);
  }
  // Metadata address is explicitly refused.
  if (addr === '169.254.169.254') {
    throw new SsrfError('Refused metadata address 169.254.169.254');
  }
  const range = parsed.range();
  if (BLOCKED_RANGES.has(range)) {
    throw new SsrfError(`Refused ${range} address: ${addr}`);
  }
}

/**
 * Validate a URL before an outbound request. Returns the resolved IP so the
 * caller MAY pin it. Throws SsrfError / AppError on any violation.
 */
export async function assertSafeUrl(
  rawUrl: string,
  opts: { allowHosts?: string[]; requireHttps?: boolean } = {},
): Promise<{ host: string; address: string }> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new AppError('invalid_url', `Invalid URL: ${rawUrl}`, { status: 400 });
  }

  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new SsrfError(`Refused scheme: ${url.protocol}`);
  }

  const host = url.hostname;

  // An explicitly allowlisted host is operator-trusted: skip the HTTPS
  // requirement and the private-range checks (e.g. an internal http gateway).
  if (hostAllowed(host, opts.allowHosts ?? [])) {
    return { host, address: host };
  }

  if ((opts.requireHttps ?? true) && url.protocol !== 'https:') {
    throw new SsrfError('HTTPS is required');
  }

  // If the host is already an IP literal, check it directly.
  if (ipaddr.isValid(host)) {
    assertPublicIp(host);
    return { host, address: host };
  }

  // Otherwise resolve and check every returned address.
  const results = await lookup(host, { all: true });
  if (results.length === 0) throw new SsrfError(`Host did not resolve: ${host}`);
  for (const r of results) {
    assertPublicIp(r.address);
  }
  return { host, address: results[0]!.address };
}
