/**
 * Thin client for the public widget API (spec §12). Carries the widget key and
 * the visitor token; never stores anything sensitive beyond the opaque token in
 * sessionStorage so a reload resumes the same conversation.
 */

export interface WidgetConfig {
  enabled: boolean;
  launcher_enabled: boolean;
  launcher_position: 'bottom-right' | 'bottom-left';
  launcher_offset_x: number;
  launcher_offset_y: number;
  launcher_icon_url: string;
  panel_width: number;
  panel_height: number;
  title: string;
  greeting: string;
  placeholder: string;
  quick_replies: string[];
  off_message: string;
  primary_color: string;
  accent_color: string;
  surface_color: string;
  text_color: string;
  radius: number;
  font_family: string;
  theme: 'light' | 'dark' | 'auto';
  show_branding: boolean;
  show_tool_status: boolean;
  show_sources: boolean;
  custom_css: string;
  consent_enabled: boolean;
  consent_text: string;
  consent_text_version: string;
  max_message_length: number;
}

export interface SendResult {
  ok: boolean;
  reply?: string;
  code?: string | null;
  error?: string;
  retry_after?: number;
  status: number;
}

export class ApiClient {
  private token: string | null = null;
  private sessionId: string | null = null;

  constructor(
    private readonly baseUrl: string,
    private readonly key: string,
    private readonly storageKey: string,
  ) {
    try {
      const saved = sessionStorage.getItem(storageKey);
      if (saved) {
        const parsed = JSON.parse(saved) as { s: string; t: string };
        this.sessionId = parsed.s;
        this.token = parsed.t;
      }
    } catch {
      /* sessionStorage unavailable; run without persistence */
    }
  }

  get hasSession(): boolean {
    return Boolean(this.sessionId && this.token);
  }

  /**
   * Pre-create the session (idempotent) when the widget opens, so the server's
   * "first message too fast" dwell timer (spec §10.1) measures real time the
   * visitor spent in the panel rather than ~0ms. Without this the session is
   * created at first send and every first message is rejected as `too_fast`.
   */
  async startSession(pageUrl: string, locale: string): Promise<void> {
    await this.ensureSession(pageUrl, locale);
  }

  private persist(): void {
    try {
      if (this.sessionId && this.token) {
        sessionStorage.setItem(this.storageKey, JSON.stringify({ s: this.sessionId, t: this.token }));
      }
    } catch {
      /* ignore */
    }
  }

  async getConfig(): Promise<WidgetConfig | null> {
    const res = await fetch(`${this.baseUrl}/v1/widget/config?key=${encodeURIComponent(this.key)}`, {
      headers: { 'x-orc-key': this.key },
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { ok: boolean; config: WidgetConfig };
    return body.ok ? body.config : null;
  }

  private async ensureSession(pageUrl: string, locale: string): Promise<void> {
    if (this.hasSession) return;
    const res = await fetch(`${this.baseUrl}/v1/widget/sessions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-orc-key': this.key },
      body: JSON.stringify({ page_url: pageUrl, locale }),
    });
    const body = (await res.json()) as { ok: boolean; session_id?: string; visitor_token?: string };
    if (body.ok && body.session_id && body.visitor_token) {
      this.sessionId = body.session_id;
      this.token = body.visitor_token;
      this.persist();
    }
  }

  async send(message: string, pageUrl: string, locale: string): Promise<SendResult> {
    await this.ensureSession(pageUrl, locale);
    if (!this.sessionId || !this.token) {
      return { ok: false, error: 'no_session', status: 0 };
    }
    const res = await fetch(
      `${this.baseUrl}/v1/widget/sessions/${this.sessionId}/messages`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-orc-key': this.key,
          'x-orc-visitor-token': this.token,
        },
        body: JSON.stringify({ message, page_url: pageUrl }),
      },
    );
    let body: Partial<SendResult> = {};
    try {
      body = (await res.json()) as Partial<SendResult>;
    } catch {
      /* non-JSON */
    }
    return {
      ok: Boolean(body.ok),
      reply: body.reply,
      code: body.code ?? null,
      error: body.error,
      retry_after: body.retry_after,
      status: res.status,
    };
  }

  async forget(): Promise<void> {
    if (!this.sessionId || !this.token) return;
    try {
      await fetch(`${this.baseUrl}/v1/widget/sessions/${this.sessionId}`, {
        method: 'DELETE',
        headers: { 'x-orc-key': this.key, 'x-orc-visitor-token': this.token },
      });
    } catch {
      /* best effort */
    }
    this.sessionId = null;
    this.token = null;
    try {
      sessionStorage.removeItem(this.storageKey);
    } catch {
      /* ignore */
    }
  }
}
