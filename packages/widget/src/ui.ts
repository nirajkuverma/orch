import { ApiClient, type WidgetConfig } from './api.js';
import { buildStyles } from './styles.js';
import { renderMarkdown } from './markdown.js';

export interface WidgetContext {
  pageUrl: string;
  locale: string;
}

type Listener = (...args: unknown[]) => void;

/** Product branding shown in the overlay footer. */
const BRAND = 'Kudosoft';

const ARROW_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>';
const COPY_SVG =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>';

/**
 * The widget view (spec §13). A floating "ask bar" pinned to the viewport that
 * expands into a near-fullscreen overlay once a message is sent. Lives entirely
 * inside a Shadow DOM for style isolation; assistant text is rendered with the
 * safe Markdown builder (DOM nodes only).
 */
export class WidgetUI {
  private root: ShadowRoot;
  private doc: Document;
  private bar!: HTMLElement;
  private barInput!: HTMLTextAreaElement;
  private suggestions!: HTMLElement;
  private overlay!: HTMLElement;
  private log!: HTMLElement;
  private overlayInput!: HTMLTextAreaElement;
  private sendButtons: HTMLButtonElement[] = [];
  private isOpen = false;
  private sending = false;
  private blurTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners: Record<string, Listener[]> = {};

  constructor(
    host: HTMLElement,
    private readonly config: WidgetConfig,
    private readonly api: ApiClient,
    private readonly ctx: WidgetContext,
  ) {
    this.root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    this.doc = host.ownerDocument;
  }

  on(event: string, cb: Listener): void {
    (this.listeners[event] ??= []).push(cb);
  }
  private emit(event: string, ...args: unknown[]): void {
    for (const cb of this.listeners[event] ?? []) cb(...args);
  }

  mount(): void {
    const style = this.doc.createElement('style');
    style.textContent = buildStyles(this.config);
    this.root.appendChild(style);

    if (!this.config.enabled) return;
    this.buildBar();
    this.buildSuggestions();
    this.buildOverlay();
  }

  // ── The floating ask bar ──────────────────────────────────────────────
  private buildBar(): void {
    const bar = el(this.doc, 'div', 'bar');
    const ta = this.makeInput();
    const send = this.makeSendButton(() => void this.submitFrom(ta));
    ta.addEventListener('focus', () => this.showSuggestions());
    ta.addEventListener('blur', () => this.scheduleHideSuggestions());
    bar.append(ta, send);
    this.bar = bar;
    this.barInput = ta;
    this.root.appendChild(bar);
  }

  private buildSuggestions(): void {
    const wrap = el(this.doc, 'div', 'suggestions hidden');
    for (const q of this.config.quick_replies.slice(0, 4)) {
      const b = el(this.doc, 'button');
      b.type = 'button';
      b.textContent = q;
      // mousedown fires before the input's blur, so the chip survives the blur.
      b.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this.hideSuggestions();
        void this.send(q);
      });
      wrap.appendChild(b);
    }
    this.suggestions = wrap;
    if (this.config.quick_replies.length) this.root.appendChild(wrap);
  }

  private showSuggestions(): void {
    if (this.blurTimer) clearTimeout(this.blurTimer);
    if (!this.isOpen && this.config.quick_replies.length) this.suggestions.classList.remove('hidden');
  }
  private hideSuggestions(): void {
    this.suggestions?.classList.add('hidden');
  }
  private scheduleHideSuggestions(): void {
    this.blurTimer = setTimeout(() => this.hideSuggestions(), 180);
  }

  // ── The fullscreen overlay ────────────────────────────────────────────
  private buildOverlay(): void {
    const overlay = el(this.doc, 'div', 'overlay hidden');
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', this.config.title || 'Chat');

    const head = el(this.doc, 'div', 'ohead');
    const close = el(this.doc, 'button', 'oclose');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close chat');
    close.textContent = '\u2715';
    close.addEventListener('click', () => this.close());
    head.appendChild(close);

    const log = el(this.doc, 'div', 'olog');
    log.setAttribute('role', 'log');
    log.setAttribute('aria-live', 'polite');
    this.log = log;

    const composer = el(this.doc, 'div', 'ocomposer');
    const inner = el(this.doc, 'div', 'innerbar');
    const ta = this.makeInput();
    const send = this.makeSendButton(() => void this.submitFrom(ta));
    inner.append(ta, send);
    composer.appendChild(inner);
    this.overlayInput = ta;

    overlay.append(head, log);
    if (this.config.consent_enabled && this.config.consent_text) {
      const c = el(this.doc, 'div', 'consent');
      c.textContent = this.config.consent_text;
      overlay.appendChild(c);
    }
    overlay.appendChild(composer);
    const brand = el(this.doc, 'div', 'brand');
    brand.innerHTML = `Powered by <b></b>`;
    brand.querySelector('b')!.textContent = BRAND;
    overlay.appendChild(brand);

    overlay.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.close();
    });

    this.overlay = overlay;
    this.root.appendChild(overlay);
  }

  // ── Controls ──────────────────────────────────────────────────────────
  open(): void {
    if (this.isOpen || !this.config.enabled) return;
    this.isOpen = true;
    this.hideSuggestions();
    this.bar.classList.add('hidden');
    this.overlay.classList.remove('hidden');
    this.emit('open');
    setTimeout(() => this.overlayInput.focus(), 0);
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.overlay.classList.add('hidden');
    this.bar.classList.remove('hidden');
    this.emit('close');
    setTimeout(() => this.barInput.focus(), 0);
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  // ── Sending ───────────────────────────────────────────────────────────
  private makeInput(): HTMLTextAreaElement {
    const ta = el(this.doc, 'textarea');
    ta.rows = 1;
    ta.setAttribute('aria-label', 'Message');
    ta.placeholder = this.config.placeholder || 'Type your question…';
    ta.maxLength = this.config.max_message_length || 1000;
    ta.addEventListener('input', () => {
      ta.style.height = 'auto';
      ta.style.height = `${Math.min(ta.scrollHeight, 120)}px`;
    });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void this.submitFrom(ta);
      }
    });
    return ta;
  }

  private makeSendButton(onClick: () => void): HTMLButtonElement {
    const b = el(this.doc, 'button', 'sendbtn');
    b.type = 'button';
    b.setAttribute('aria-label', 'Send message');
    b.innerHTML = ARROW_SVG;
    b.addEventListener('click', onClick);
    this.sendButtons.push(b);
    return b;
  }

  private submitFrom(ta: HTMLTextAreaElement): void {
    const text = ta.value.trim();
    if (!text) return;
    ta.value = '';
    ta.style.height = 'auto';
    void this.send(text);
  }

  /** Programmatic send (OrcChat.send) and the shared send path. */
  sendProgrammatic(text: string): void {
    void this.send(text);
  }

  private async send(text: string): Promise<void> {
    if (this.sending || !text.trim()) return;
    if (!this.isOpen) this.open();

    this.appendTurn('user', text);
    this.emit('message', { role: 'user', text });

    this.sending = true;
    this.setSendDisabled(true);
    const typing = this.appendTyping();
    try {
      const res = await this.api.send(text, this.ctx.pageUrl, this.ctx.locale);
      typing.remove();
      if (res.status === 429) {
        this.appendError(`Too many messages. Try again in ${res.retry_after ?? 30}s.`);
      } else if (res.status === 410 || res.code === 'session_closed') {
        this.appendError('This conversation has ended. Reload the page to start a new one.');
      } else if (res.reply) {
        this.appendTurn('assistant', res.reply);
        this.emit('message', { role: 'assistant', text: res.reply });
      } else {
        this.appendError(this.config.off_message || 'Something went wrong. Please try again.');
      }
    } catch {
      typing.remove();
      this.appendError('Network error. Please try again.');
    } finally {
      this.sending = false;
      this.setSendDisabled(false);
    }
  }

  private setSendDisabled(disabled: boolean): void {
    for (const b of this.sendButtons) b.disabled = disabled;
  }

  // ── Messages ──────────────────────────────────────────────────────────
  private appendTurn(role: 'user' | 'assistant', text: string): void {
    const turn = el(this.doc, 'div', `turn ${role}`);
    const bubble = el(this.doc, 'div', 'bubble');
    if (role === 'assistant') {
      bubble.appendChild(renderMarkdown(text, { allowedLinkDomains: [] }, this.doc));
    } else {
      bubble.textContent = text;
    }
    const meta = el(this.doc, 'div', 'meta');
    const time = el(this.doc, 'span');
    time.textContent = formatTime();
    const copy = el(this.doc, 'button', 'copybtn');
    copy.type = 'button';
    copy.setAttribute('aria-label', 'Copy message');
    copy.innerHTML = COPY_SVG;
    copy.addEventListener('click', () => void copyText(text));
    meta.append(time, copy);
    turn.append(bubble, meta);
    this.push(turn);
  }

  private appendTyping(): HTMLElement {
    const t = el(this.doc, 'div', 'typing');
    t.setAttribute('aria-label', 'Assistant is typing');
    for (let i = 0; i < 3; i++) t.appendChild(el(this.doc, 'span'));
    this.push(t);
    return t;
  }

  private appendError(text: string): void {
    const m = el(this.doc, 'div', 'oerror');
    m.setAttribute('role', 'alert');
    m.textContent = text;
    this.push(m);
  }

  private push(node: HTMLElement): void {
    this.log.appendChild(node);
    this.log.scrollTop = this.log.scrollHeight;
  }

  setContext(partial: Partial<WidgetContext>): void {
    Object.assign(this.ctx, partial);
  }

  destroy(): void {
    if (this.blurTimer) clearTimeout(this.blurTimer);
    this.overlay?.remove();
    this.bar?.remove();
    this.suggestions?.remove();
    this.listeners = {};
  }
}

function el<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className?: string,
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  return node;
}

function formatTime(): string {
  try {
    return new Date().toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  } catch {
    return '';
  }
}

async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard?.writeText(text);
  } catch {
    /* clipboard unavailable */
  }
}
