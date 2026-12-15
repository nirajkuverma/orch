import { describe, it, expect } from 'vitest';
import { renderMarkdown } from '../src/markdown.js';

/** Append the fragment to a fresh div once; read html/text from that div. */
function box(frag: DocumentFragment): HTMLDivElement {
  const div = document.createElement('div');
  div.appendChild(frag);
  return div;
}
const html = (frag: DocumentFragment): string => box(frag).innerHTML;

describe('safe markdown renderer (§13.2)', () => {
  it('ACCEPTANCE: HTML in model output renders as inert text, not markup', () => {
    const d = box(renderMarkdown('<img src=x onerror=alert(1)> hello <script>alert(2)</script>'));
    // The angle brackets are escaped by the DOM; no real <img>/<script> node.
    expect(d.innerHTML).not.toContain('<img');
    expect(d.innerHTML).not.toContain('<script');
    expect(d.innerHTML).toContain('&lt;img');
    expect(d.textContent).toContain('<img src=x onerror=alert(1)> hello');
    expect(d.querySelector('img')).toBeNull();
    expect(d.querySelector('script')).toBeNull();
  });

  it('renders bold, italic and inline code as elements', () => {
    const out = html(renderMarkdown('This is **bold**, *italic* and `code`.'));
    expect(out).toContain('<strong>bold</strong>');
    expect(out).toContain('<em>italic</em>');
    expect(out).toContain('<code>code</code>');
  });

  it('keeps http(s) links with safe rel/target and drops javascript: links', () => {
    const ok = html(renderMarkdown('See [docs](https://example.com/x)'));
    expect(ok).toContain('href="https://example.com/x"');
    expect(ok).toContain('rel="noopener nofollow"');
    expect(ok).toContain('target="_blank"');

    const bad = box(renderMarkdown('[click](javascript:alert(1))'));
    expect(bad.innerHTML).not.toContain('javascript:');
    expect(bad.querySelector('a')).toBeNull();
    expect(bad.textContent).toContain('click'); // de-linked, label kept
  });

  it('enforces a link-domain allowlist', () => {
    const d = box(
      renderMarkdown('[a](https://good.com/1) and [b](https://evil.com/2)', {
        allowedLinkDomains: ['good.com'],
      }),
    );
    expect(d.innerHTML).toContain('href="https://good.com/1"');
    expect(d.innerHTML).not.toContain('evil.com');
    expect(d.textContent).toContain('b'); // evil link de-linked to text
  });

  it('builds bullet lists and paragraphs', () => {
    const out = html(renderMarkdown('Intro line\n\n- one\n- two'));
    expect(out).toContain('<p>');
    expect(out).toContain('<ul>');
    expect(out).toContain('<li>one</li>');
    expect(out).toContain('<li>two</li>');
  });

  it('a link label containing HTML is still inert', () => {
    const frag = renderMarkdown('[<b>x</b>](https://example.com)');
    const out = html(frag);
    expect(out).toContain('href="https://example.com"');
    // The label is set via textContent, so the <b> is escaped.
    expect(out).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(out).not.toContain('<b>x</b>');
  });
});
