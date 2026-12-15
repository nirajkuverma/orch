import { describe, it, expect } from 'vitest';
import { queryOne, queryAll, queryFirstOf, parsePath } from './jsonpath.js';

describe('jsonpath dialect', () => {
  it('dotted keys', () => {
    expect(queryOne({ a: { b: { c: 5 } } }, 'a.b.c')).toBe(5);
  });

  it('numeric index', () => {
    expect(queryOne({ choices: [{ message: { content: 'hi' } }] }, 'choices[0].message.content')).toBe(
      'hi',
    );
  });

  it('negative index', () => {
    expect(queryOne({ a: [1, 2, 3] }, 'a[-1]')).toBe(3);
  });

  it('wildcard flattens arrays', () => {
    expect(queryAll({ a: [{ x: 1 }, { x: 2 }] }, 'a[*].x')).toEqual([1, 2]);
  });

  it('equality filter (Responses-style content)', () => {
    const resp = {
      output: [
        {
          content: [
            { type: 'reasoning', text: 'think' },
            { type: 'output_text', text: 'answer' },
          ],
        },
      ],
    };
    expect(queryOne(resp, 'output[0].content[type=="output_text"].text')).toBe('answer');
  });

  it('queryFirstOf tries paths in order', () => {
    const usage = { usage: { input_tokens: 10 } };
    expect(queryFirstOf(usage, ['usage.prompt_tokens', 'usage.input_tokens'])).toBe(10);
  });

  it('returns undefined for missing paths', () => {
    expect(queryOne({ a: 1 }, 'a.b.c')).toBeUndefined();
  });

  it('rejects malformed paths rather than evaluating them', () => {
    expect(() => parsePath('a.b;rm -rf')).toThrowError();
  });

  it('never calls through to code (filter value is compared, not executed)', () => {
    const r = { items: [{ k: 'constructor', v: 1 }] };
    expect(queryOne(r, 'items[k=="constructor"].v')).toBe(1);
  });
});
