import type { WidgetConfig } from './api.js';

/**
 * CSS injected into the Shadow DOM (spec §13.4). Lives inside the shadow root so
 * host-page styles cannot reach in and these cannot leak out.
 *
 * Design: a floating pill "ask bar" pinned to the viewport. Focusing it reveals
 * suggestion chips; sending the first message expands a near-fullscreen
 * overlay that holds the conversation. The colour scheme follows the
 * workspace's `theme` setting — dark, light, or auto (match the visitor's
 * system preference) — and the brand accent comes from primary_color.
 */

/** Theme colour tokens. Layout stays identical; only these swap per theme. */
const PALETTES: Record<'dark' | 'light', Record<string, string>> = {
  dark: {
    '--orc-bg': '#0a0a0b',
    '--orc-sheet': '#0a0a0b',
    '--orc-bar': '#141518',
    '--orc-chip': '#1b1d22',
    '--orc-chip-hover': '#24262c',
    '--orc-chip-text': '#d6d8dc',
    '--orc-text': '#ececec',
    '--orc-muted': '#8a8f98',
    '--orc-border': 'rgba(255,255,255,.10)',
    '--orc-code-bg': 'rgba(255,255,255,.08)',
    '--orc-bar-shadow': '0 12px 40px rgba(0,0,0,.55)',
    '--orc-close-bg': '#f3f4f6',
    '--orc-close-text': '#111',
    '--orc-brand': '#5b616b',
  },
  light: {
    '--orc-bg': '#ffffff',
    '--orc-sheet': '#ffffff',
    '--orc-bar': '#f4f4f5',
    '--orc-chip': '#f1f2f4',
    '--orc-chip-hover': '#e6e7ea',
    '--orc-chip-text': '#3f3f46',
    '--orc-text': '#18181b',
    '--orc-muted': '#6b7280',
    '--orc-border': 'rgba(0,0,0,.12)',
    '--orc-code-bg': 'rgba(0,0,0,.06)',
    '--orc-bar-shadow': '0 12px 40px rgba(0,0,0,.18)',
    '--orc-close-bg': '#18181b',
    '--orc-close-text': '#fff',
    '--orc-brand': '#9ca3af',
  },
};

function paletteVars(p: Record<string, string>): string {
  return Object.entries(p)
    .map(([k, v]) => `${k}: ${v};`)
    .join('\n  ');
}

export function buildStyles(config: WidgetConfig): string {
  const theme = config.theme === 'light' || config.theme === 'dark' ? config.theme : 'auto';
  const base = theme === 'light' ? PALETTES.light : PALETTES.dark;
  return `
:host {
  all: initial;
  --orc-primary: ${cssColor(config.primary_color, '#2563eb')};
  --orc-accent: ${cssColor(config.accent_color, '#3b82f6')};
  ${paletteVars(base)}
  --orc-radius: ${clampPx(config.radius, 0, 48, 18)};
  --orc-maxw: ${clampPx(config.panel_width, 480, 900, 680)};
  --orc-font: ${config.font_family && config.font_family !== 'inherit' ? config.font_family : 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif'};
  font-family: var(--orc-font);
  color: var(--orc-text);
}
${theme === 'auto' ? `@media (prefers-color-scheme: light) {\n:host {\n  ${paletteVars(PALETTES.light)}\n}\n}` : ''}
* { box-sizing: border-box; }
.hidden { display: none !important; }

/* ── Floating ask bar ─────────────────────────────────────────────────── */
.bar {
  position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%);
  width: min(var(--orc-maxw), calc(100vw - 28px)); z-index: 2147483000;
  display: flex; align-items: flex-end; gap: 8px;
  background: var(--orc-bar); border: 1px solid var(--orc-border);
  border-radius: 999px; padding: 7px 7px 7px 20px;
  box-shadow: var(--orc-bar-shadow);
}
.bar textarea {
  flex: 1; background: transparent; border: none; color: var(--orc-text);
  font: inherit; font-size: 16px; line-height: 1.4; resize: none;
  max-height: 120px; padding: 10px 0; outline: none;
}
.bar textarea::placeholder { color: var(--orc-muted); }
.sendbtn {
  width: 44px; height: 44px; flex: none; border: none; border-radius: 50%;
  background: var(--orc-primary); color: #fff; cursor: pointer;
  display: flex; align-items: center; justify-content: center;
}
.sendbtn:hover { background: var(--orc-accent); }
.sendbtn:disabled { opacity: .45; cursor: not-allowed; }
.sendbtn svg { width: 20px; height: 20px; }

/* ── Suggestions (on focus) ──────────────────────────────────────────── */
.suggestions {
  position: fixed; left: 50%; transform: translateX(-50%); bottom: 90px;
  width: min(var(--orc-maxw), calc(100vw - 28px));
  display: flex; flex-direction: column; align-items: flex-start; gap: 8px;
  z-index: 2147483000;
}
.suggestions button {
  background: var(--orc-chip); border: 1px solid var(--orc-border);
  color: var(--orc-chip-text); border-radius: 16px; padding: 11px 18px; font: inherit;
  font-size: 15px; cursor: pointer; text-align: left; max-width: 100%;
}
.suggestions button:hover { background: var(--orc-chip-hover); }

/* ── Fullscreen overlay ───────────────────────────────────────────────── */
.overlay {
  position: fixed; inset: 0; z-index: 2147483001; background: var(--orc-bg);
  display: flex; flex-direction: column;
}
.ohead { display: flex; align-items: center; justify-content: flex-end; padding: 16px 20px; }
.oclose {
  width: 42px; height: 42px; border-radius: 50%; border: none; cursor: pointer;
  background: var(--orc-close-bg); color: var(--orc-close-text); font-size: 18px; line-height: 1;
  display: flex; align-items: center; justify-content: center;
}
.oclose:hover { opacity: .85; }
.olog {
  flex: 1; overflow-y: auto; width: 100%; max-width: 820px; margin: 0 auto;
  padding: 8px 20px 20px; display: flex; flex-direction: column; gap: 20px;
}
.turn { display: flex; flex-direction: column; gap: 7px; max-width: 86%; }
.turn.user { align-self: flex-end; align-items: flex-end; }
.turn.assistant { align-self: flex-start; align-items: flex-start; }
.bubble { font-size: 15px; line-height: 1.6; word-wrap: break-word; }
.turn.user .bubble {
  background: var(--orc-primary); color: #fff; padding: 11px 16px;
  border-radius: 18px; border-bottom-right-radius: 6px;
}
.turn.assistant .bubble { color: var(--orc-text); }
.bubble p { margin: 0 0 8px; } .bubble p:last-child { margin: 0; }
.bubble ul, .bubble ol { margin: 6px 0; padding-left: 20px; }
.bubble code { background: var(--orc-code-bg); padding: 1px 5px; border-radius: 5px; font-size: 13px; }
.bubble a { color: var(--orc-accent); }
.meta { display: flex; align-items: center; gap: 8px; font-size: 12px; color: var(--orc-muted); }
.copybtn { background: transparent; border: none; color: var(--orc-muted); cursor: pointer; padding: 2px; display: inline-flex; border-radius: 4px; }
.copybtn:hover { color: var(--orc-text); }
.copybtn svg { width: 14px; height: 14px; }
.typing { display: inline-flex; gap: 5px; align-self: flex-start; padding: 4px 0; }
.typing span { width: 7px; height: 7px; border-radius: 50%; background: var(--orc-muted); animation: orc-bounce 1.2s infinite ease-in-out; }
.typing span:nth-child(2) { animation-delay: .15s; }
.typing span:nth-child(3) { animation-delay: .3s; }
.oerror { align-self: center; color: #f87171; font-size: 14px; text-align: center; }

/* overlay composer reuses the pill bar, but static at the bottom */
.ocomposer {
  width: 100%; max-width: 820px; margin: 0 auto; padding: 8px 20px 10px;
  display: flex; align-items: flex-end; gap: 8px;
}
.ocomposer .innerbar {
  flex: 1; display: flex; align-items: flex-end; gap: 8px;
  background: var(--orc-bar); border: 1px solid var(--orc-border);
  border-radius: 999px; padding: 7px 7px 7px 20px;
}
.ocomposer textarea {
  flex: 1; background: transparent; border: none; color: var(--orc-text);
  font: inherit; font-size: 16px; line-height: 1.4; resize: none;
  max-height: 120px; padding: 10px 0; outline: none;
}
.ocomposer textarea::placeholder { color: var(--orc-muted); }
.consent { max-width: 820px; margin: 0 auto; width: 100%; padding: 0 20px 6px; font-size: 12px; color: var(--orc-muted); }
.brand { text-align: center; font-size: 12px; color: var(--orc-brand); padding: 6px 0 12px; }
.brand b { color: var(--orc-muted); font-weight: 600; }

@media (max-width: 520px) {
  .bar, .suggestions { width: calc(100vw - 20px); }
}
@media (prefers-reduced-motion: no-preference) {
  .overlay { animation: orc-fade .18s ease-out; }
  @keyframes orc-fade { from { opacity: 0; } to { opacity: 1; } }
  @keyframes orc-bounce { 0%, 60%, 100% { transform: translateY(0); opacity: .5; } 30% { transform: translateY(-5px); opacity: 1; } }
}
${sanitizeCss(config.custom_css)}
`.trim();
}

/** Allow only a safe colour token (hex / rgb / named); fall back otherwise. */
function cssColor(v: string, fallback: string): string {
  return /^#[0-9a-fA-F]{3,8}$|^rgb\([\d\s,.%]+\)$|^[a-zA-Z]+$/.test(v ?? '') ? v : fallback;
}

function clampPx(v: number, min: number, max: number, def: number): string {
  const n = Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : def;
  return `${n}px`;
}

/** Defence in depth: strip constructs that could break out of the <style>. */
function sanitizeCss(css: string): string {
  return (css ?? '').replace(/<\/?\s*style/gi, '').replace(/@import[^;]*;?/gi, '').replace(/expression\s*\(/gi, '');
}
