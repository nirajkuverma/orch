import { useEffect, useRef } from 'react';

/**
 * React wrapper for the Orc chat widget (spec §13.6). Loads the CDN bundle
 * once, mounts one instance, and destroys it on unmount so Strict Mode's
 * double-invoke and route changes never leave a second widget behind.
 */
export interface OrcChatProps {
  /** Public widget key. */
  apiKey: string;
  /** API base URL, e.g. https://chat.example.com. */
  baseUrl: string;
  /** URL of the widget bundle, e.g. https://cdn.example.com/widget/v1/orc-chat.js. */
  scriptUrl: string;
  mode?: 'floating' | 'inline';
  autoOpen?: boolean;
  onMessage?: (msg: { role: string; text: string }) => void;
}

interface Controller {
  open(): void;
  close(): void;
  send(text: string): void;
  setContext(ctx: Record<string, unknown>): void;
  on(event: string, cb: (...args: unknown[]) => void): void;
  forget(): Promise<void>;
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
    const sel = `script[data-orc-loader="${scriptUrl}"]`;
    const done = (): void => (w.OrcChat ? resolve(w.OrcChat) : reject(new Error('OrcChat missing')));
    const existing = document.querySelector<HTMLScriptElement>(sel);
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

export function OrcChat(props: OrcChatProps): null {
  const ref = useRef<Controller | null>(null);
  useEffect(() => {
    let cancelled = false;
    void ensureScript(props.scriptUrl)
      .then((g) =>
        g.init({ key: props.apiKey, baseUrl: props.baseUrl, mode: props.mode, autoOpen: props.autoOpen }),
      )
      .then((c) => {
        if (cancelled) {
          c.destroy();
          return;
        }
        ref.current = c;
        if (props.onMessage) {
          c.on('message', (m) => props.onMessage!(m as { role: string; text: string }));
        }
      });
    return () => {
      cancelled = true;
      ref.current?.destroy();
      ref.current = null;
    };
    // Re-mount only when the connection identity changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.apiKey, props.baseUrl, props.scriptUrl]);
  return null;
}

export default OrcChat;
