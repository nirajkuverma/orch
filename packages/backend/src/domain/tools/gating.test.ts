import { describe, it, expect } from 'vitest';
import { toolIsOffered, gatingSummary } from './gating.js';

describe('tool gating', () => {
  it('no gating = always offered', () => {
    expect(toolIsOffered(undefined, 1, {})).toBe(true);
  });

  it('min_turn hides the tool before the turn', () => {
    expect(toolIsOffered({ min_turn: 2 }, 1, {})).toBe(false);
    expect(toolIsOffered({ min_turn: 2 }, 2, {})).toBe(true);
  });

  it('hide_after_turn hides the tool later', () => {
    expect(toolIsOffered({ hide_after_turn: 3 }, 4, {})).toBe(false);
    expect(toolIsOffered({ hide_after_turn: 3 }, 3, {})).toBe(true);
  });

  it('require_flags needs every flag', () => {
    expect(toolIsOffered({ require_flags: ['contact_shared'] }, 1, {})).toBe(false);
    expect(
      toolIsOffered({ require_flags: ['contact_shared'] }, 1, { contact_shared: true }),
    ).toBe(true);
  });

  it('require_any_flag needs at least one', () => {
    expect(toolIsOffered({ require_any_flag: ['a', 'b'] }, 1, { b: true })).toBe(true);
    expect(toolIsOffered({ require_any_flag: ['a', 'b'] }, 1, {})).toBe(false);
  });

  it('summarizes gating for admins', () => {
    expect(gatingSummary({ min_turn: 2, require_flags: ['contact_shared'] })).toBe(
      'from turn 2, needs contact_shared',
    );
  });
});
