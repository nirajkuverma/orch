import { renderJsonBody, redactSecrets, TemplateError } from '@orch/shared';
import type { HeaderRow, ResponseMap, NormalizedResponse } from './types.js';
import { sendProviderRequest } from './httpClient.js';
import { parseResponse } from './responseMap.js';

export interface ProviderProfileLike {
  method: string;
  url: string;
  headers: HeaderRow[];
  bodyTemplate: string;
  responseMap: ResponseMap;
  maxSeconds: number;
  providerHostAllowlist?: string[];
}

export interface RenderVars {
  instructions?: string;
  input?: unknown;
  tools?: unknown;
  max_output_tokens?: number;
  previous_response_id?: string;
  session_id?: string;
  [k: string]: unknown;
}

export interface AdapterResult {
  response: NormalizedResponse;
  /** Redacted request snapshot for traces (secrets replaced with ••••). */
  trace: {
    method: string;
    url: string;
    headers: Record<string, string>;
    body: unknown;
  };
}

/** Raw substitution for URL/header values (secrets allowed in query strings). */
function renderRaw(
  template: string,
  vars: Record<string, unknown>,
  secrets: Record<string, string>,
): string {
  return template.replace(/\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g, (_m, name: string) => {
    if (name.startsWith('secret.')) return secrets[name.slice(7)] ?? '';
    const v = vars[name];
    return v === undefined || v === null ? '' : String(v);
  });
}

/**
 * Render and send one provider request, returning the normalized response and a
 * redacted trace. Throws TemplateError if the body does not render to JSON.
 */
export async function callProvider(
  profile: ProviderProfileLike,
  vars: RenderVars,
  secrets: Record<string, string>,
): Promise<AdapterResult> {
  // Body: JSON-safe substitution (security control).
  const body = renderJsonBody(profile.bodyTemplate, { values: vars, secrets });

  // URL + headers: raw substitution.
  const url = renderRaw(profile.url, vars, secrets);
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  for (const h of profile.headers) {
    if (!h.enabled) continue;
    headers[h.key] = renderRaw(h.value, vars, secrets);
  }

  const bodyText = JSON.stringify(body);
  const result = await sendProviderRequest({
    method: profile.method,
    url,
    headers,
    body: bodyText,
    timeoutSeconds: profile.maxSeconds,
    allowHosts: profile.providerHostAllowlist,
  });

  const parsed = parseResponse(profile.responseMap, result.json ?? {}, {
    httpStatus: result.httpStatus,
    latencyMs: result.latencyMs,
  });

  if (result.networkError && !parsed.error) {
    parsed.error = result.networkError;
  }

  // Build a redacted trace: replace secret values everywhere.
  const secretValues = Object.values(secrets);
  const redactedHeaders: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    redactedHeaders[k] = redactSecrets(v, secretValues);
  }
  const trace = {
    method: profile.method,
    url: redactSecrets(url, secretValues),
    headers: redactedHeaders,
    body: JSON.parse(redactSecrets(bodyText, secretValues)),
  };

  return { response: parsed, trace };
}

export { TemplateError };
