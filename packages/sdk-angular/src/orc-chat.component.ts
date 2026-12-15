import {
  Component,
  Input,
  Output,
  EventEmitter,
  OnInit,
  OnDestroy,
} from '@angular/core';

/**
 * Angular standalone component wrapping the Orc chat widget (spec §13.6).
 * Loads the CDN bundle once and destroys the instance in ngOnDestroy.
 *
 *   <orc-chat [apiKey]="key" [baseUrl]="base" [scriptUrl]="url"></orc-chat>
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

@Component({
  selector: 'orc-chat',
  standalone: true,
  template: '',
})
export class OrcChatComponent implements OnInit, OnDestroy {
  @Input() apiKey = '';
  @Input() baseUrl = '';
  @Input() scriptUrl = '';
  @Input() mode: 'floating' | 'inline' = 'floating';
  @Input() autoOpen = false;
  @Output() message = new EventEmitter<{ role: string; text: string }>();

  private controller: Controller | null = null;
  private cancelled = false;

  ngOnInit(): void {
    void ensureScript(this.scriptUrl)
      .then((g) =>
        g.init({ key: this.apiKey, baseUrl: this.baseUrl, mode: this.mode, autoOpen: this.autoOpen }),
      )
      .then((c) => {
        if (this.cancelled) {
          c.destroy();
          return;
        }
        this.controller = c;
        c.on('message', (m) => this.message.emit(m as { role: string; text: string }));
      });
  }

  ngOnDestroy(): void {
    this.cancelled = true;
    this.controller?.destroy();
    this.controller = null;
  }
}
