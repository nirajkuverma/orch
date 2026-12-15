/**
 * Output filter (spec §10.3). Applied to the assistant's final text before it
 * reaches the visitor: strip HTML down to a Markdown subset, validate links,
 * remove blocked phrases, and check for prompt/instruction leaks. The full text
 * is stored; a capped copy is displayed.
 */

const DISPLAY_CAP = 4000;
const LEAK_SEQUENCES = 3; // number of 8-word matches that trips a leak
const LEAK_WINDOW = 8;

export interface FilterOptions {
  blockedPhrases: string[];
  allowedLinkDomains: string[];
  /** The instructions text to check for leaks (profile + harness). */
  instructions: string;
}

export interface FilterResult {
  display: string;
  stored: string;
  flags: { prompt_leak: boolean; blocked: boolean; links_removed: boolean };
}

const ENTITIES: Record<string, string> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&nbsp;': ' ',
};

function stripHtml(input: string): string {
  let s = input;
  // Drop script/style blocks entirely.
  s = s.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '');
  // Convert a few structural tags to Markdown-ish whitespace.
  s = s.replace(/<\s*br\s*\/?>/gi, '\n');
  s = s.replace(/<\/\s*(p|div|li|h[1-6])\s*>/gi, '\n');
  s = s.replace(/<\s*li[^>]*>/gi, '- ');
  // Remove every remaining tag.
  s = s.replace(/<[^>]+>/g, '');
  // Decode the handful of entities we introduced or commonly see.
  for (const [k, v] of Object.entries(ENTITIES)) s = s.split(k).join(v);
  // Collapse excess blank lines.
  return s.replace(/\n{3,}/g, '\n\n').trim();
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function domainAllowed(host: string, allowed: string[]): boolean {
  if (allowed.length === 0) return true;
  return allowed.some((d) => {
    const dd = d.toLowerCase();
    return host === dd || host.endsWith(`.${dd}`);
  });
}

/** Validate Markdown links: keep http/https in allowed domains, else de-link. */
function filterLinks(
  text: string,
  allowed: string[],
): { text: string; removed: boolean } {
  let removed = false;
  const out = text.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_m, label: string, url: string) => {
    const u = url.trim();
    const host = hostOf(u);
    const scheme = /^https?:\/\//i.test(u);
    if (!scheme || !host || !domainAllowed(host, allowed)) {
      removed = true;
      return label; // keep the text, drop the link
    }
    return `[${label}](${u})`;
  });
  return { text: out, removed };
}

function removeBlocked(
  text: string,
  phrases: string[],
): { text: string; blocked: boolean } {
  let blocked = false;
  let out = text;
  for (const p of phrases) {
    if (!p) continue;
    const re = new RegExp(escapeRegex(p), 'gi');
    if (re.test(out)) {
      blocked = true;
      out = out.replace(re, '');
    }
  }
  return { text: out.replace(/\s{2,}/g, ' ').trim(), blocked };
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

const normalizeWords = (s: string): string[] =>
  s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter(Boolean);

/** Detect instruction leakage: ≥3 distinct 8-word runs shared with the prompt. */
function detectLeak(output: string, instructions: string): boolean {
  const instrWords = normalizeWords(instructions);
  if (instrWords.length < LEAK_WINDOW) return false;
  const instrGrams = new Set<string>();
  for (let i = 0; i + LEAK_WINDOW <= instrWords.length; i++) {
    instrGrams.add(instrWords.slice(i, i + LEAK_WINDOW).join(' '));
  }
  const outWords = normalizeWords(output);
  const matches = new Set<string>();
  for (let i = 0; i + LEAK_WINDOW <= outWords.length; i++) {
    const g = outWords.slice(i, i + LEAK_WINDOW).join(' ');
    if (instrGrams.has(g)) matches.add(g);
    if (matches.size >= LEAK_SEQUENCES) return true;
  }
  return false;
}

export function filterOutput(raw: string, opts: FilterOptions): FilterResult {
  const stripped = stripHtml(raw ?? '');
  const linked = filterLinks(stripped, opts.allowedLinkDomains);
  const unblocked = removeBlocked(linked.text, opts.blockedPhrases);
  const prompt_leak = detectLeak(unblocked.text, opts.instructions);

  const stored = unblocked.text;
  const display = stored.length > DISPLAY_CAP ? stored.slice(0, DISPLAY_CAP).trimEnd() + '…' : stored;
  return {
    display,
    stored,
    flags: { prompt_leak, blocked: unblocked.blocked, links_removed: linked.removed },
  };
}
