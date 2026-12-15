import { describe, it, expect } from 'vitest';
import { validateArgs } from './validate.js';

const schema = {
  type: 'object',
  properties: {
    n: { type: 'integer' },
    name: { type: 'string', minLength: 1, maxLength: 5 },
    email: { type: 'string', format: 'email' },
    mode: { type: 'string', enum: ['a', 'b'] },
    flag: { type: 'boolean', default: false },
  },
  required: ['n'],
  additionalProperties: false,
};

describe('tool argument validation (strict subset, no coercion)', () => {
  it('ACCEPTANCE: "5" for an integer is invalid (no coercion)', () => {
    const r = validateArgs(schema, { n: '5' });
    expect(r.ok).toBe(false);
    expect(r.errors?.join(' ')).toMatch(/n:/);
  });

  it('accepts a real integer', () => {
    const r = validateArgs(schema, { n: 5 });
    expect(r.ok).toBe(true);
  });

  it('applies defaults', () => {
    const r = validateArgs(schema, { n: 1 });
    expect((r.value as { flag: boolean }).flag).toBe(false);
  });

  it('drops unknown properties (additionalProperties:false)', () => {
    const r = validateArgs(schema, { n: 1, sneaky: 'x' });
    expect(r.ok).toBe(true);
    expect('sneaky' in (r.value as object)).toBe(false);
  });

  it('reports a bad email', () => {
    const r = validateArgs(schema, { n: 1, email: 'not-an-email' });
    expect(r.ok).toBe(false);
    expect(r.errors?.join(' ')).toMatch(/email/);
  });

  it('enforces enum', () => {
    expect(validateArgs(schema, { n: 1, mode: 'c' }).ok).toBe(false);
    expect(validateArgs(schema, { n: 1, mode: 'a' }).ok).toBe(true);
  });

  it('reports missing required', () => {
    const r = validateArgs(schema, {});
    expect(r.ok).toBe(false);
    expect(r.errors?.join(' ')).toMatch(/n/);
  });

  it('does not mutate the caller input', () => {
    const input = { n: 1, sneaky: 'x' };
    validateArgs(schema, input);
    expect('sneaky' in input).toBe(true);
  });
});
