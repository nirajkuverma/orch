import { ApiClient, type WidgetConfig } from './api.js';
import { buildStyles } from './styles.js';
import { renderMarkdown } from './markdown.js';

export interface WidgetContext {
  pageUrl: string;
  locale: string;
}

type Listener = (...args: unknown[]) => void;

/**
 * The widget view (spec §13). Lives entirely inside a Shadow DOM for style
 * isolation. Assistant text is rendered with the safe Markdown builder (DOM
 * nodes only). Keyboard accessible: role=log + aria-live for new messages,
 * focus trap in the panel, Esc to close.
 */
export class WidgetUI {
  private root: ShadowRoot;
  private doc: Document;
  private panel: HTMLElement | null = null;
  private launcher: HTMLButtonElement | null = null;
  private log: HTMLElement | null = null;
  private textarea: HTMLTextAreaElement | null = null;
  private sendBtn: HTMLButtonElement | null = null;
  private unreadDot: HTMLElement | null = null;
  private isOpen = false;
  private sending = false;
  private greeted = false;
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

    if (this.config.launcher_enabled) {
      const launcher = el(this.doc, 'button', 'launcher');
      launcher.setAttribute('aria-label', this.config.title || 'Open chat');
      launcher.setAttribute('aria-haspopup', 'dialog');
      launcher.textContent = '💬';
      const dot = el(this.doc, 'span', 'unread');
      dot.style.display = 'none';
      dot.setAttribute('aria-hidden', 'true');
      launcher.appendChild(dot);
      launcher.addEventListener('click', () => this.toggle());
      this.root.appendChild(launcher);
      this.launcher = launcher;
      this.unreadDot = dot;
    }
  }

  open(): void {
    if (this.isOpen || !this.config.enabled) return;
    this.isOpen = true;
    this.buildPanel();
    this.textarea?.focus();
    if (this.unreadDot) this.unreadDot.style.display = 'none';
    this.emit('open');
  }

  close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.panel?.remove();
    this.panel = null;
    this.launcher?.focus();
    this.emit('close');
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  private buildPanel(): void {
    const panel = el(this.doc, 'div', 'panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-modal', 'false');
    panel.setAttribute('aria-label', this.config.title || 'Chat');

    const header = el(this.doc, 'div', 'header');
    const h = el(this.doc, 'h1');
    h.textContent = this.config.title || 'Chat';
    const closeBtn = el(this.doc, 'button');
    closeBtn.setAttribute('aria-label', 'Close chat');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => this.close());
    header.append(h, closeBtn);

    const log = el(this.doc, 'div', 'log');
    log.setAttribute('role', 'log');
    log.setAttribute('aria-live', 'polite');
    log.setAttribute('aria-relevant', 'additions');
    this.log = log;

    const composer = this.buildComposer();

    panel.append(header, log);
    if (this.config.quick_replies.length) panel.appendChild(this.buildQuickReplies());
    if (this.config.consent_enabled && this.config.consent_text) {
      panel.appendChild(this.buildConsent());
    }
    panel.appendChild(composer);
    if (this.config.show_branding) {
      const b = el(this.doc, 'div', 'branding');
      b.textContent = 'Powered by Orc';
      panel.appendChild(b);
    }

    panel.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') this.close();
      if (e.key === 'Tab') this.trapFocus(e);
    });

    this.panel = panel;
    this.root.appendChild(panel);

    if (!this.greeted && this.config.greeting) {
      this.appendAssistant(this.config.greeting);
      this.greeted = true;
    }
  }

  private buildComposer(): HTMLElement {
    const composer = el(this.doc, 'div', 'composer');
    const ta = el(this.doc, 'textarea');
    ta.setAttribute('rows', '1');
    ta.setAttribute('aria-label', 'Message');
    ta.placeholder = this.config.placeholder || 'Type your question…';
    ta.maxLength = this.config.max_message_length || 1000;
    ta.addEventListener('input', () => {
      ta.style.height = 'auto';
      ta.style.height = `${Math.min(ta.scrollHeight, 96)}px`;
    });
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        void this.submit();
      }
    });
    // Honeypot field (spec §10.1), visually hidden and off-screen.
    const hp = el(this.doc, 'input', 'hp');
    hp.setAttribute('tabindex', '-1');
    hp.setAttribute('aria-hidden', 'true');
    hp.setAttribute('autocomplete', 'off');
    hp.name = 'orc_hp';
    const send = el(this.doc, 'button');
    send.textContent = 'Send';
    send.setAttribute('aria-label', 'Send message');
    send.addEventListener('click', () => void this.submit());
    this.textarea = ta;
    this.sendBtn = send;
    composer.append(ta, hp, send);
    return composer;
  }

  private buildQuickReplies(): HTMLElement {
    const wrap = el(this.doc, 'div', 'quick');
    for (const q of this.config.quick_replies.slice(0, 5)) {
      const b = el(this.doc, 'button');
      b.textContent = q;
      b.addEventListener('click', () => {
        if (this.textarea) this.textarea.value = q;
        void this.submit();
      });
      wrap.appendChild(b);
    }
    return wrap;
  }

  private buildConsent(): HTMLElement {
    const c = el(this.doc, 'div', 'consent');
    c.textContent = this.config.consent_text;
    return c;
  }

  private trapFocus(e: KeyboardEvent): void {
    if (!this.panel) return;
    const focusable = this.panel.querySelectorAll<HTMLElement>(
      'button, textarea, a[href], input:not([tabindex="-1"])',
    );
    if (focusable.length === 0) return;
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    const active = this.root.activeElement as HTMLElement | null;
    if (e.shiftKey && active === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && active === last) {
      e.preventDefault();
      first.focus();
    }
  }

  private async submit(): Promise<void> {
    if (this.sending || !this.textarea) return;
    const text = this.textarea.value.trim();
    if (!text) return;
    this.textarea.value = '';
    this.textarea.style.height = 'auto';
    this.appendUser(text);
    this.emit('message', { role: 'user', text });

    this.sending = true;
    if (this.sendBtn) this.sendBtn.disabled = true;
    const status = this.appendStatus('…');
    try {
      const res = await this.api.send(text, this.ctx.pageUrl, this.ctx.locale);
      status.remove();
      if (res.status === 429) {
        this.appendError(`Too many messages. Try again in ${res.retry_after ?? 30}s.`);
      } else if (res.status === 410 || res.code === 'session_closed') {
        this.appendError('This conversation has ended. Reload the page to start a new one.');
      } else if (res.reply) {
        this.appendAssistant(res.reply);
        this.emit('message', { role: 'assistant', text: res.reply });
      } else {
        this.appendError(this.config.off_message || 'Something went wrong. Please try again.');
      }
    } catch {
      status.remove();
      this.appendError('Network error. Please try again.');
    } finally {
      this.sending = false;
      if (this.sendBtn) this.sendBtn.disabled = false;
      this.textarea?.focus();
    }
  }

  private appendUser(text: string): void {
    const m = el(this.doc, 'div', 'msg user');
    m.textContent = text;
    this.push(m);
  }
  private appendAssistant(text: string): void {
    const m = el(this.doc, 'div', 'msg assistant');
    m.appendChild(
      renderMarkdown(
        text,
        { allowedLinkDomains: this.config.show_sources ? [] : [] },
        this.doc,
      ),
    );
    this.push(m);
    if (!this.isOpen && this.unreadDot) this.unreadDot.style.display = 'block';
  }
  private appendStatus(text: string): HTMLElement {
    const m = el(this.doc, 'div', 'status');
    m.textContent = text;
    this.push(m);
    return m;
  }
  private appendError(text: string): void {
    const m = el(this.doc, 'div', 'error');
    m.setAttribute('role', 'alert');
    m.textContent = text;
    this.push(m);
  }
  private push(node: HTMLElement): void {
    this.log?.appendChild(node);
    if (this.log) this.log.scrollTop = this.log.scrollHeight;
  }

  /** Programmatic send (OrcChat.send). Opens the panel if needed. */
  sendProgrammatic(text: string): void {
    if (!this.isOpen) this.open();
    if (this.textarea) this.textarea.value = text;
    void this.submit();
  }

  setContext(partial: Partial<WidgetContext>): void {
    Object.assign(this.ctx, partial);
  }

  destroy(): void {
    this.panel?.remove();
    this.launcher?.remove();
    this.panel = null;
    this.launcher = null;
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
