import type { MountOptions, WidgetController } from './widget.js';

/** The global the CDN bundle installs on window (spec §13.1). */
export interface OrcChatGlobal {
  init(opts: MountOptions): Promise<WidgetController>;
  ready(cb: (c: WidgetController) => void): void;
}

declare global {
  interface Window {
    OrcChat?: OrcChatGlobal;
  }
}

/**
 * Ensure the widget bundle is loaded once, then resolve the global. Used by the
 * framework wrappers so a host app can `import` a component without bundling the
 * widget itself — the script is fetched from the CDN like any website would.
 */
export function ensureScript(scriptUrl: string): Promise<OrcChatGlobal> {
  return new Promise((resolve, reject) => {
    if (window.OrcChat) {
      resolve(window.OrcChat);
      return;
    }
    const existing = document.querySelector<HTMLScriptElement>(
      `script[data-orc-loader="${scriptUrl}"]`,
    );
    const onReady = (): void => {
      if (window.OrcChat) resolve(window.OrcChat);
      else reject(new Error('OrcChat failed to initialise'));
    };
    if (existing) {
      existing.addEventListener('load', onReady);
      existing.addEventListener('error', () => reject(new Error('OrcChat script failed to load')));
      return;
    }
    const s = document.createElement('script');
    s.src = scriptUrl;
    s.async = true;
    s.setAttribute('data-orc-loader', scriptUrl);
    s.setAttribute('data-orc-auto', 'false'); // the wrapper mounts explicitly
    s.addEventListener('load', onReady);
    s.addEventListener('error', () => reject(new Error('OrcChat script failed to load')));
    document.head.appendChild(s);
  });
}
