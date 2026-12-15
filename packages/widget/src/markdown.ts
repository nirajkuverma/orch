/**
 * Markdown subset renderer (spec §13.2). SECURITY CONTROL: the assistant text
 * is never assigned via innerHTML. Every piece of text becomes a DOM text node
 * and every element is built with createElement, so `<img src=x onerror=...>`
 * and any other HTML in the model output renders as literal, inert text.
 *
 * Supported: paragraphs, blank-line breaks, `-`/`*` bullet lists, inline
 * **bold**, *italic*, `code`, and [label](url) links (http/https only, with an
 * optional host allowlist). Everything else is passed through as plain text.
 */

export interface MarkdownOptions {
  /** If non-empty, only links to these hosts (or subdomains) are kept. */
  allowedLinkDomains?: string[];
}

function hostAllowed(url: string, allowed: string[]): boolean {
  if (allowed.length === 0) return true;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  return allowed.some((d) => {
    const dd = d.toLowerCase();
    return host === dd || host.endsWith(`.${dd}`);
  });
}

function isHttp(url: string): boolean {
  return /^https?:\/\//i.test(url.trim());
}

/** Render inline spans into `parent` as DOM nodes (never innerHTML). */
function renderInline(parent: Node, text: string, opts: MarkdownOptions): void {
  const doc = parent.ownerDocument ?? document;
  // Ordered matchers; the earliest match in the string wins each iteration.
  const patterns: { re: RegExp; make: (m: RegExpExecArray) => Node | null }[] = [
    {
      re: /`([^`]+)`/,
      make: (m) => {
        const el = doc.createElement('code');
        el.textContent = m[1]!;
        return el;
      },
    },
    {
      re: /\[([^\]]+)\]\(([^)\s]+)\)/,
      make: (m) => {
        const label = m[1]!;
        const url = m[2]!.trim();
        if (!isHttp(url) || !hostAllowed(url, opts.allowedLinkDomains ?? [])) {
          return doc.createTextNode(label); // de-link, keep the words
        }
        const a = doc.createElement('a');
        a.setAttribute('href', url);
        a.setAttribute('target', '_blank');
        a.setAttribute('rel', 'noopener nofollow');
        a.textContent = label;
        return a;
      },
    },
    {
      re: /\*\*([^*]+)\*\*/,
      make: (m) => {
        const el = doc.createElement('strong');
        renderInline(el, m[1]!, opts);
        return el;
      },
    },
    {
      re: /\*([^*]+)\*/,
      make: (m) => {
        const el = doc.createElement('em');
        renderInline(el, m[1]!, opts);
        return el;
      },
    },
  ];

  let rest = text;
  while (rest.length > 0) {
    let best: { index: number; length: number; node: Node | null } | null = null;
    for (const p of patterns) {
      const m = p.re.exec(rest);
      if (m && (best === null || m.index < best.index)) {
        best = { index: m.index, length: m[0].length, node: p.make(m) };
      }
    }
    if (!best) {
      parent.appendChild(doc.createTextNode(rest));
      break;
    }
    if (best.index > 0) parent.appendChild(doc.createTextNode(rest.slice(0, best.index)));
    if (best.node) parent.appendChild(best.node);
    rest = rest.slice(best.index + best.length);
  }
}

/** Build a DocumentFragment for one assistant message. */
export function renderMarkdown(
  text: string,
  opts: MarkdownOptions = {},
  doc: Document = document,
): DocumentFragment {
  const frag = doc.createDocumentFragment();
  const blocks = (text ?? '').replace(/\r\n/g, '\n').split(/\n{2,}/);
  for (const block of blocks) {
    const lines = block.split('\n');
    const isList = lines.length > 0 && lines.every((l) => /^\s*[-*]\s+/.test(l) || l.trim() === '');
    if (isList) {
      const ul = doc.createElement('ul');
      for (const line of lines) {
        const t = line.replace(/^\s*[-*]\s+/, '').trim();
        if (!t) continue;
        const li = doc.createElement('li');
        renderInline(li, t, opts);
        ul.appendChild(li);
      }
      if (ul.childNodes.length) frag.appendChild(ul);
      continue;
    }
    const p = doc.createElement('p');
    lines.forEach((line, i) => {
      if (i > 0) p.appendChild(doc.createElement('br'));
      renderInline(p, line, opts);
    });
    if (p.childNodes.length) frag.appendChild(p);
  }
  return frag;
}
