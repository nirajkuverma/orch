import { describe, it, expect } from 'vitest';
import {
  renderTemplate,
  renderJsonBody,
  extractPlaceholders,
  redactSecrets,
  TemplateError,
} from './template.js';

describe('renderTemplate', () => {
  it('replaces a quoted placeholder with a JSON string, consuming the quotes', () => {
    const out = renderTemplate('{"input": "{{input}}"}', { values: { input: 'hello' } });
    expect(out).toBe('{"input": "hello"}');
    expect(JSON.parse(out)).toEqual({ input: 'hello' });
  });

  it('replaces a bare placeholder with the JSON-encoded value', () => {
    const out = renderTemplate('{"tools": {{tools}}}', {
      values: { tools: [{ name: 'x' }] },
    });
    expect(JSON.parse(out)).toEqual({ tools: [{ name: 'x' }] });
  });

  it('ACCEPTANCE: visitor text cannot break out of its JSON string or add fields', () => {
    const malicious = '", "model": "x';
    const out = renderTemplate('{"input": "{{input}}", "model": "safe"}', {
      values: { input: malicious },
    });
    const parsed = JSON.parse(out) as Record<string, unknown>;
    expect(parsed.input).toBe(malicious); // the whole thing is one string
    expect(parsed.model).toBe('safe'); // attacker did not overwrite model
    expect(Object.keys(parsed)).toEqual(['input', 'model']);
  });

  it('encodes numbers and booleans without quotes', () => {
    const out = renderTemplate('{"n": {{max_output_tokens}}}', {
      values: { max_output_tokens: 2000 },
    });
    expect(JSON.parse(out)).toEqual({ n: 2000 });
  });

  it('resolves {{secret.NAME}} from secrets', () => {
    const out = renderTemplate('{"key": "{{secret.API_KEY}}"}', {
      values: {},
      secrets: { API_KEY: 'sk-123' },
    });
    expect(JSON.parse(out)).toEqual({ key: 'sk-123' });
  });

  it('throws TemplateError on unknown placeholder', () => {
    expect(() => renderTemplate('{"x": {{nope}}}', { values: {} })).toThrowError(
      TemplateError,
    );
  });

  it('renderJsonBody throws when result is not valid JSON', () => {
    expect(() => renderJsonBody('{bad', { values: {} })).toThrowError(TemplateError);
  });
});

describe('extractPlaceholders', () => {
  it('lists unique names', () => {
    expect(extractPlaceholders('{{a}} {{b}} "{{a}}"').sort()).toEqual(['a', 'b']);
  });
});

describe('redactSecrets', () => {
  it('replaces secret values with bullets', () => {
    expect(redactSecrets('Authorization: Bearer sk-123', ['sk-123'])).toBe(
      'Authorization: Bearer ••••',
    );
  });
});
