import { createWidget, type MountOptions, type WidgetController } from './widget.js';

/**
 * Entry for the CDN bundle (spec §13.1). Reads data-* attributes from its own
 * <script> tag and auto-mounts, unless data-orc-auto="false". Also exposes a
 * global `OrcChat` with imperative controls: open/close/send/setContext/on/
 * destroy, plus init() for manual mounting.
 */
interface OrcGlobal extends Partial<WidgetController> {
  init(opts: MountOptions): Promise<WidgetController>;
  ready(cb: (c: WidgetController) => void): void;
}

function currentScript(): HTMLScriptElement | null {
  if (document.currentScript instanceof HTMLScriptElement) return document.currentScript;
  const scripts = document.getElementsByTagName('script');
  for (let i = scripts.length - 1; i >= 0; i--) {
    if (scripts[i]!.src && /orc-chat(\.min)?\.js/.test(scripts[i]!.src)) return scripts[i]!;
  }
  return null;
}

function optionsFromScript(script: HTMLScriptElement): MountOptions | null {
  const key = script.getAttribute('data-orc-key');
  if (!key) return null;
  let baseUrl = script.getAttribute('data-orc-base') ?? '';
  if (!baseUrl) {
    try {
      baseUrl = new URL(script.src).origin;
    } catch {
      baseUrl = location.origin;
    }
  }
  const mode = script.getAttribute('data-orc-mode') === 'inline' ? 'inline' : 'floating';
  return {
    key,
    baseUrl,
    mode,
    target: script.getAttribute('data-orc-target') ?? undefined,
    locale: script.getAttribute('data-orc-locale') ?? undefined,
    autoOpen: script.getAttribute('data-orc-open') === 'true',
  };
}

const readyCbs: ((c: WidgetController) => void)[] = [];
let controller: WidgetController | null = null;

function bind(c: WidgetController): void {
  controller = c;
  global.open = () => c.open();
  global.close = () => c.close();
  global.toggle = () => c.toggle();
  global.send = (t: string) => c.send(t);
  global.setContext = (ctx) => c.setContext(ctx);
  global.on = (e, cb) => c.on(e, cb);
  global.forget = () => c.forget();
  global.destroy = () => c.destroy();
  for (const cb of readyCbs.splice(0)) cb(c);
}

const global: OrcGlobal = {
  async init(opts: MountOptions) {
    const c = await createWidget(opts);
    bind(c);
    return c;
  },
  ready(cb) {
    if (controller) cb(controller);
    else readyCbs.push(cb);
  },
};

// Expose the global.
(window as unknown as { OrcChat: OrcGlobal }).OrcChat = global;

// Auto-mount from the script tag unless opted out.
const script = currentScript();
if (script && script.getAttribute('data-orc-auto') !== 'false') {
  const opts = optionsFromScript(script);
  if (opts) void global.init(opts);
}

export { createWidget };
export type { MountOptions, WidgetController };
