import { ApiClient } from './api.js';
import { WidgetUI, type WidgetContext } from './ui.js';

export interface MountOptions {
  /** Public widget key. */
  key: string;
  /** API base URL, e.g. https://chat.example.com. Defaults to the script origin. */
  baseUrl: string;
  /** 'floating' (launcher + panel) or 'inline' (panel in a target element). */
  mode?: 'floating' | 'inline';
  /** Target selector/element for inline mode. */
  target?: string | HTMLElement;
  pageUrl?: string;
  locale?: string;
  /** Open the panel immediately. */
  autoOpen?: boolean;
}

export interface WidgetController {
  open(): void;
  close(): void;
  toggle(): void;
  send(text: string): void;
  setContext(ctx: Partial<WidgetContext>): void;
  on(event: 'open' | 'close' | 'message', cb: (...args: unknown[]) => void): void;
  forget(): Promise<void>;
  destroy(): void;
}

const NOOP: WidgetController = {
  open() {},
  close() {},
  toggle() {},
  send() {},
  setContext() {},
  on() {},
  async forget() {},
  destroy() {},
};

/**
 * Create and mount one widget instance (spec §13.1). Fetches /config; if the
 * workspace has chat disabled, returns an inert controller. No cookies, no
 * fingerprinting — only an opaque session token in sessionStorage.
 */
export async function createWidget(opts: MountOptions): Promise<WidgetController> {
  const api = new ApiClient(opts.baseUrl, opts.key, `orc:${opts.key}`);
  const config = await api.getConfig();
  if (!config || !config.enabled) return NOOP;

  const host = document.createElement('div');
  host.setAttribute('data-orc-widget', '');
  const mountPoint =
    opts.mode === 'inline' ? resolveTarget(opts.target) ?? document.body : document.body;
  mountPoint.appendChild(host);

  const ctx: WidgetContext = {
    pageUrl: opts.pageUrl ?? location.href,
    locale: opts.locale ?? document.documentElement.lang ?? 'en',
  };
  const ui = new WidgetUI(host, config, api, ctx);
  ui.mount();
  if (opts.autoOpen || opts.mode === 'inline') ui.open();

  return {
    open: () => ui.open(),
    close: () => ui.close(),
    toggle: () => ui.toggle(),
    send: (t: string) => ui.sendProgrammatic(t),
    setContext: (c) => ui.setContext(c),
    on: (e, cb) => ui.on(e, cb),
    forget: () => api.forget(),
    destroy: () => {
      ui.destroy();
      host.remove();
    },
  };
}

function resolveTarget(target?: string | HTMLElement): HTMLElement | null {
  if (!target) return null;
  if (typeof target !== 'string') return target;
  return document.querySelector<HTMLElement>(target);
}
