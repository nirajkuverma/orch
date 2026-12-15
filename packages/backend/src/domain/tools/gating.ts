import type { Gating } from './types.js';

/**
 * Decide whether a tool should be offered to the model this turn (spec §9.4).
 * Flags come from session.state (e.g. consent, contact_shared).
 */
export function toolIsOffered(
  gating: Gating | undefined | null,
  turnNo: number,
  flags: Record<string, unknown>,
): boolean {
  if (!gating) return true;
  if (gating.min_turn && turnNo < gating.min_turn) return false;
  if (gating.hide_after_turn && gating.hide_after_turn > 0 && turnNo > gating.hide_after_turn) {
    return false;
  }
  if (gating.require_flags && gating.require_flags.length > 0) {
    for (const f of gating.require_flags) {
      if (!flags[f]) return false;
    }
  }
  if (gating.require_any_flag && gating.require_any_flag.length > 0) {
    const any = gating.require_any_flag.some((f) => Boolean(flags[f]));
    if (!any) return false;
  }
  return true;
}

/** A human-readable summary for the admin list (e.g. "from turn 2, needs contact shared"). */
export function gatingSummary(gating: Gating | undefined | null): string {
  if (!gating) return 'always';
  const parts: string[] = [];
  if (gating.min_turn) parts.push(`from turn ${gating.min_turn}`);
  if (gating.hide_after_turn && gating.hide_after_turn > 0) {
    parts.push(`until turn ${gating.hide_after_turn}`);
  }
  if (gating.require_flags?.length) parts.push(`needs ${gating.require_flags.join(', ')}`);
  if (gating.require_any_flag?.length) {
    parts.push(`needs any of ${gating.require_any_flag.join(', ')}`);
  }
  return parts.length ? parts.join(', ') : 'always';
}
