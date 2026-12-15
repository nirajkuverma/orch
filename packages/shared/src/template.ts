/**
 * Provider body-template renderer (spec §7.2).
 *
 * SECURITY CONTROL, not a convenience. Placeholders are written in the JSON
 * body template as either `"{{name}}"` (quoted) or bare `{{name}}`. Both forms
 * are replaced by the JSON-encoded value. Because the value is always
 * JSON-encoded, a string value is emitted as a complete JSON string literal
 * (with its own quotes), so visitor text can never break out of its string or
 * inject extra fields. The quoted form `"{{name}}"` therefore has its
 * surrounding quotes consumed by the replacement — they are part of the token.
 *
 * After rendering, callers MUST parse the result as JSON; if it does not parse,
 * the send is blocked.
 */

export interface TemplateContext {
  /** Flat values addressable as {{key}}. */
  values: Record<string, unknown>;
  /** Secret values addressable as {{secret.NAME}}, resolved at send time. */
  secrets?: Record<string, string>;
}

const PLACEHOLDER_RE = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;

export class TemplateError extends Error {
  readonly missing: string[];
  constructor(message: string, missing: string[]) {
    super(message);
    this.name = 'TemplateError';
    this.missing = missing;
  }
}

/** Extract the unique placeholder names used in a template. */
export function extractPlaceholders(template: string): string[] {
  const seen = new Set<string>();
  for (const m of template.matchAll(PLACEHOLDER_RE)) {
    seen.add(m[1]!);
  }
  return [...seen];
}

function resolve(name: string, ctx: TemplateContext): { found: boolean; value: unknown } {
  if (name.startsWith('secret.')) {
    const key = name.slice('secret.'.length);
    const secrets = ctx.secrets ?? {};
    if (Object.prototype.hasOwnProperty.call(secrets, key)) {
      return { found: true, value: secrets[key] };
    }
    return { found: false, value: undefined };
  }
  if (Object.prototype.hasOwnProperty.call(ctx.values, name)) {
    return { found: true, value: ctx.values[name] };
  }
  return { found: false, value: undefined };
}

/**
 * Render a JSON body template. Every placeholder value is JSON-encoded.
 * A quoted placeholder `"{{x}}"` and a bare `{{x}}` render identically.
 *
 * Throws TemplateError listing any unknown placeholders.
 */
export function renderTemplate(template: string, ctx: TemplateContext): string {
  const missing: string[] = [];

  // First consume quoted placeholders so the quotes are not left behind.
  const quoted = template.replace(
    /"\s*\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}\s*"/g,
    (_full, name: string) => {
      const { found, value } = resolve(name, ctx);
      if (!found) {
        missing.push(name);
        return '""';
      }
      return JSON.stringify(value ?? null);
    },
  );

  const rendered = quoted.replace(PLACEHOLDER_RE, (_full, name: string) => {
    const { found, value } = resolve(name, ctx);
    if (!found) {
      missing.push(name);
      return 'null';
    }
    return JSON.stringify(value ?? null);
  });

  if (missing.length > 0) {
    throw new TemplateError(`Unknown placeholders: ${[...new Set(missing)].join(', ')}`, [
      ...new Set(missing),
    ]);
  }
  return rendered;
}

/** Render and parse as JSON. Throws if the rendered body is not valid JSON. */
export function renderJsonBody(template: string, ctx: TemplateContext): unknown {
  const rendered = renderTemplate(template, ctx);
  try {
    return JSON.parse(rendered);
  } catch (e) {
    throw new TemplateError(
      `Rendered body is not valid JSON: ${(e as Error).message}`,
      [],
    );
  }
}

/**
 * Redact secret values in an arbitrary string (URL/header/body) for tracing.
 * Replaces each exact secret value with "••••". Call before persisting traces.
 */
export function redactSecrets(input: string, secretValues: string[]): string {
  let out = input;
  for (const v of secretValues) {
    if (v && v.length > 0) {
      out = out.split(v).join('••••');
    }
  }
  return out;
}
