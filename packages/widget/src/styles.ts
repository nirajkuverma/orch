import type { WidgetConfig } from './api.js';

/**
 * CSS injected into the Shadow DOM (spec §13.4). Because it lives inside the
 * shadow root, host-page styles cannot reach in and these styles cannot leak
 * out. Theme values arrive as CSS custom properties set on :host. The admin's
 * custom CSS is appended last, still scoped to the shadow root.
 */
export function buildStyles(config: WidgetConfig): string {
  const pos = config.launcher_position === 'bottom-left' ? 'left' : 'right';
  return `
:host {
  all: initial;
  --orc-primary: ${cssColor(config.primary_color, '#2563eb')};
  --orc-accent: ${cssColor(config.accent_color, '#1d4ed8')};
  --orc-surface: ${cssColor(config.surface_color, '#ffffff')};
  --orc-text: ${cssColor(config.text_color, '#111827')};
  --orc-radius: ${clampPx(config.radius, 0, 48, 14)};
  --orc-width: ${clampPx(config.panel_width, 280, 720, 384)};
  --orc-height: ${clampPx(config.panel_height, 320, 900, 580)};
  --orc-font: ${config.font_family && config.font_family !== 'inherit' ? config.font_family : 'system-ui, -apple-system, Segoe UI, Roboto, sans-serif'};
  font-family: var(--orc-font);
  color: var(--orc-text);
}
* { box-sizing: border-box; }
.launcher {
  position: fixed; bottom: ${clampPx(config.launcher_offset_y, 0, 200, 24)}; ${pos}: ${clampPx(config.launcher_offset_x, 0, 200, 24)};
  width: 56px; height: 56px; border-radius: 50%; border: none; cursor: pointer;
  background: var(--orc-primary); color: #fff; font-size: 24px; line-height: 1;
  box-shadow: 0 6px 20px rgba(0,0,0,.25); z-index: 2147483000;
  display: flex; align-items: center; justify-content: center;
}
.launcher:focus-visible { outline: 3px solid var(--orc-accent); outline-offset: 2px; }
.unread { position: absolute; top: -2px; ${pos === 'left' ? 'right' : 'left'}: -2px; width: 14px; height: 14px; border-radius: 50%; background: #ef4444; }
.panel {
  position: fixed; bottom: calc(${clampPx(config.launcher_offset_y, 0, 200, 24)} + 68px); ${pos}: ${clampPx(config.launcher_offset_x, 0, 200, 24)};
  width: var(--orc-width); max-width: calc(100vw - 32px);
  height: var(--orc-height); max-height: calc(100vh - 120px);
  background: var(--orc-surface); color: var(--orc-text);
  border-radius: var(--orc-radius); box-shadow: 0 12px 48px rgba(0,0,0,.28);
  display: flex; flex-direction: column; overflow: hidden; z-index: 2147483000;
}
.header { background: var(--orc-primary); color: #fff; padding: 12px 14px; display: flex; align-items: center; justify-content: space-between; }
.header h1 { font-size: 15px; margin: 0; font-weight: 600; }
.header button { background: transparent; border: none; color: #fff; cursor: pointer; font-size: 20px; line-height: 1; padding: 4px; border-radius: 6px; }
.header button:focus-visible { outline: 2px solid #fff; }
.log { flex: 1; overflow-y: auto; padding: 12px; display: flex; flex-direction: column; gap: 8px; }
.msg { max-width: 85%; padding: 8px 11px; border-radius: 12px; font-size: 14px; line-height: 1.45; word-wrap: break-word; }
.msg p { margin: 0 0 6px; } .msg p:last-child { margin: 0; }
.msg ul { margin: 4px 0; padding-left: 18px; }
.msg code { background: rgba(0,0,0,.08); padding: 1px 4px; border-radius: 4px; font-size: 12px; }
.msg a { color: var(--orc-accent); }
.user { align-self: flex-end; background: var(--orc-primary); color: #fff; }
.assistant { align-self: flex-start; background: rgba(0,0,0,.05); }
.status { align-self: flex-start; font-size: 12px; color: #6b7280; font-style: italic; }
.error { align-self: center; font-size: 13px; color: #b91c1c; text-align: center; }
.quick { display: flex; flex-wrap: wrap; gap: 6px; padding: 0 12px 8px; }
.quick button { background: transparent; border: 1px solid var(--orc-primary); color: var(--orc-primary); border-radius: 999px; padding: 5px 10px; font-size: 13px; cursor: pointer; }
.consent { padding: 10px 12px; font-size: 12px; color: #374151; background: rgba(0,0,0,.03); border-top: 1px solid rgba(0,0,0,.08); }
.consent label { display: flex; gap: 8px; align-items: flex-start; }
.composer { display: flex; gap: 6px; padding: 10px; border-top: 1px solid rgba(0,0,0,.08); }
.composer textarea { flex: 1; resize: none; border: 1px solid rgba(0,0,0,.2); border-radius: 10px; padding: 8px 10px; font: inherit; font-size: 14px; max-height: 96px; }
.composer textarea:focus-visible { outline: 2px solid var(--orc-accent); }
.composer button { background: var(--orc-primary); color: #fff; border: none; border-radius: 10px; padding: 0 14px; cursor: pointer; font-size: 14px; }
.composer button:disabled { opacity: .5; cursor: not-allowed; }
.hp { position: absolute; left: -9999px; width: 1px; height: 1px; opacity: 0; }
.branding { text-align: center; font-size: 11px; color: #9ca3af; padding: 4px; }
@media (max-width: 480px) {
  .panel { width: 100vw; height: 100vh; max-height: 100vh; bottom: 0; ${pos}: 0; border-radius: 0; }
}
@media (prefers-reduced-motion: no-preference) {
  .panel { animation: orc-in .16s ease-out; }
  @keyframes orc-in { from { transform: translateY(8px); opacity: 0; } to { transform: none; opacity: 1; } }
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

/** Defence in depth: strip construct that could break out of the <style>. */
function sanitizeCss(css: string): string {
  return (css ?? '').replace(/<\/?\s*style/gi, '').replace(/@import[^;]*;?/gi, '').replace(/expression\s*\(/gi, '');
}
