import { defineComponent, onMounted, onBeforeUnmount, h } from 'vue';

/**
 * Vue 3 wrapper for the Orc chat widget (spec §13.6). Loads the CDN bundle
 * once and destroys the instance on unmount.
 */
interface Controller {
  open(): void;
  close(): void;
  send(text: string): void;
  on(event: string, cb: (...args: unknown[]) => void): void;
  destroy(): void;
}
interface OrcGlobal {
  init(opts: {
    key: string;
    baseUrl: string;
    mode?: 'floating' | 'inline';
    autoOpen?: boolean;
  }): Promise<Controller>;
}

function ensureScript(scriptUrl: string): Promise<OrcGlobal> {
  const w = window as unknown as { OrcChat?: OrcGlobal };
  return new Promise((resolve, reject) => {
    if (w.OrcChat) return resolve(w.OrcChat);
    const existing = document.querySelector<HTMLScriptElement>(
      `script[data-orc-loader="${scriptUrl}"]`,
    );
    const done = (): void => (w.OrcChat ? resolve(w.OrcChat) : reject(new Error('OrcChat missing')));
    if (existing) {
      existing.addEventListener('load', done);
      return;
    }
    const s = document.createElement('script');
    s.src = scriptUrl;
    s.async = true;
    s.setAttribute('data-orc-loader', scriptUrl);
    s.setAttribute('data-orc-auto', 'false');
    s.addEventListener('load', done);
    s.addEventListener('error', () => reject(new Error('OrcChat script failed to load')));
    document.head.appendChild(s);
  });
}

export const OrcChat = defineComponent({
  name: 'OrcChat',
  props: {
    apiKey: { type: String, required: true },
    baseUrl: { type: String, required: true },
    scriptUrl: { type: String, required: true },
    mode: { type: String, default: 'floating' },
    autoOpen: { type: Boolean, default: false },
  },
  emits: ['message'],
  setup(props, { emit }) {
    let controller: Controller | null = null;
    let cancelled = false;
    onMounted(() => {
      void ensureScript(props.scriptUrl)
        .then((g) =>
          g.init({
            key: props.apiKey,
            baseUrl: props.baseUrl,
            mode: props.mode as 'floating' | 'inline',
            autoOpen: props.autoOpen,
          }),
        )
        .then((c) => {
          if (cancelled) {
            c.destroy();
            return;
          }
          controller = c;
          c.on('message', (m) => emit('message', m));
        });
    });
    onBeforeUnmount(() => {
      cancelled = true;
      controller?.destroy();
      controller = null;
    });
    return () => h('div', { 'data-orc-mount': '' });
  },
});

export default OrcChat;
