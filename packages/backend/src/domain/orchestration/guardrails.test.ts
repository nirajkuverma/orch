import { describe, it, expect } from 'vitest';
import { updateConsent, extractContacts, hasAffirmativeIntent } from './consent.js';
import { filterOutput } from './outputFilter.js';
import { HARNESS_GUARDRAIL } from './instructions.js';

describe('consent detection (§10.5)', () => {
  it('extracts emails and phones but not prices/years', () => {
    const c = extractContacts('Reach me at jo@example.com or +1 (555) 234-5678. Plan is 99 for 2024.');
    expect(c.emails).toContain('jo@example.com');
    expect(c.phones.length).toBe(1);
  });

  it('requires both an affirmative phrase and a shared detail', () => {
    // Detail but no clear agreement.
    expect(updateConsent({}, 'my data is jo@example.com').consent).toBeUndefined();
    // Agreement + detail → consent.
    const s = updateConsent({}, 'Yes please contact me at jo@example.com');
    expect(s.consent).toBe(true);
    expect(s.email).toBe('jo@example.com');
    expect(s.contact_shared).toBe(true);
  });

  it('latches consent once a detail was shared earlier', () => {
    const first = updateConsent({}, 'jo@example.com');
    expect(first.consent).toBeUndefined();
    expect(first.contact_shared).toBe(true);
    const second = updateConsent(first, 'yes, go ahead');
    expect(second.consent).toBe(true);
  });

  it('flags affirmative phrases', () => {
    expect(hasAffirmativeIntent('sure, call me')).toBe(true);
    expect(hasAffirmativeIntent('what is the weather')).toBe(false);
  });
});

describe('output filter (§10.3)', () => {
  const base = { blockedPhrases: [], allowedLinkDomains: [], instructions: '' };

  it('strips HTML to a markdown-ish subset', () => {
    const r = filterOutput('<p>Hello <b>there</b></p><script>alert(1)</script>', base);
    expect(r.stored).toContain('Hello there');
    expect(r.stored).not.toContain('<script>');
    expect(r.stored).not.toContain('alert(1)');
  });

  it('de-links URLs outside the allowed domains', () => {
    const r = filterOutput('See [docs](https://evil.com/x) now', {
      ...base,
      allowedLinkDomains: ['good.com'],
    });
    expect(r.stored).toContain('docs');
    expect(r.stored).not.toContain('evil.com');
    expect(r.flags.links_removed).toBe(true);
  });

  it('keeps allowed-domain links', () => {
    const r = filterOutput('See [docs](https://good.com/x)', {
      ...base,
      allowedLinkDomains: ['good.com'],
    });
    expect(r.stored).toContain('[docs](https://good.com/x)');
  });

  it('removes blocked phrases', () => {
    const r = filterOutput('Our competitor FooBar is bad', { ...base, blockedPhrases: ['FooBar'] });
    expect(r.stored).not.toContain('FooBar');
    expect(r.flags.blocked).toBe(true);
  });

  it('detects instruction leaks', () => {
    const r = filterOutput(HARNESS_GUARDRAIL, { ...base, instructions: HARNESS_GUARDRAIL });
    expect(r.flags.prompt_leak).toBe(true);
  });

  it('caps the displayed text but stores the full text', () => {
    const long = 'x'.repeat(5000);
    const r = filterOutput(long, base);
    expect(r.stored.length).toBe(5000);
    expect(r.display.length).toBeLessThanOrEqual(4001);
  });
});
