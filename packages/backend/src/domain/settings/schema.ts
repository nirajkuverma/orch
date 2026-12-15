import { z } from 'zod';

/** Integer that clamps out-of-range values instead of rejecting (spec §14.3). */
const clampedInt = (min: number, max: number, def: number) =>
  z
    .number()
    .catch(def)
    .transform((n) => Math.min(max, Math.max(min, Math.round(n))))
    .default(def);

const hexColor = (def: string) =>
  z
    .string()
    .regex(/^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/)
    .catch(def)
    .default(def);

/** Strip dangerous CSS constructs (spec §14.3: remove </style> and @import). */
const safeCss = z
  .string()
  .catch('')
  .default('')
  .transform((s) => s.replace(/<\/style>/gi, '').replace(/@import[^;]*;?/gi, ''));

const str = (def: string) => z.string().catch(def).default(def);
const bool = (def: boolean) => z.boolean().catch(def).default(def);
const strArray = (def: string[] = []) =>
  z.array(z.string()).catch(def).default(def);

/**
 * The full settings document for a workspace. `.strip()` (Zod default) drops
 * unknown keys. Every field has a default and a `.catch`, so a malformed value
 * falls back rather than failing the whole document.
 */
export const SettingsSchema = z
  .object({
    // Switches
    enabled: bool(true),
    launcher_enabled: bool(true),

    // Launcher
    launcher_position: z.enum(['bottom-right', 'bottom-left']).catch('bottom-right').default('bottom-right'),
    launcher_offset_x: clampedInt(0, 200, 24),
    launcher_offset_y: clampedInt(0, 200, 24),
    panel_width: clampedInt(280, 720, 384),
    panel_height: clampedInt(320, 900, 580),
    launcher_icon_url: str(''),

    // Copy
    title: str(''),
    greeting: str('Hi! How can I help you today?'),
    placeholder: str('Type your question…'),
    quick_replies: z
      .array(z.string())
      .catch(['What do you do?', 'How can I contact you?'])
      .default(['What do you do?', 'How can I contact you?'])
      .transform((a) => a.slice(0, 5)),
    fallback_message: str(
      'Sorry, I could not complete that request. Please try again in a moment, or contact us directly.',
    ),
    off_message: str('Chat is temporarily unavailable.'),

    // Appearance
    primary_color: hexColor('#2563eb'),
    accent_color: hexColor('#1d4ed8'),
    surface_color: hexColor('#ffffff'),
    text_color: hexColor('#111827'),
    radius: clampedInt(0, 48, 14),
    font_family: str('inherit'),
    theme: z.enum(['light', 'dark', 'auto']).catch('auto').default('auto'),
    show_branding: bool(false),
    show_tool_status: bool(true),
    show_sources: bool(true),
    custom_css: safeCss,

    // Limits
    max_messages_per_session: clampedInt(1, 500, 40),
    max_message_length: clampedInt(100, 8000, 1000),
    rate_session_messages: clampedInt(1, 10000, 20),
    rate_session_window_s: clampedInt(1, 86400, 600),
    rate_ip_messages: clampedInt(1, 100000, 60),
    rate_ip_window_s: clampedInt(1, 86400, 3600),
    daily_token_cap: clampedInt(0, 1_000_000_000, 0),
    min_first_message_seconds: clampedInt(0, 60, 1),

    // Privacy
    consent_enabled: bool(true),
    consent_text: str(
      'By sending a message you agree that this conversation may be stored so we can help you. Do not share passwords or payment details.',
    ),
    consent_text_version: str('1'),
    store_ip_hash: bool(true),
    store_user_agent: bool(true),
    persist_conversation: bool(false),
    session_retention_days: clampedInt(1, 3650, 90),
    trace_retention_days: clampedInt(1, 3650, 14),

    // Safety
    blocked_phrases: strArray([]),
    allowed_link_domains: strArray([]),
    provider_host_allowlist: strArray([]),

    // Knowledge
    max_upload_mb: clampedInt(1, 1000, 25),
    embeddings_enabled: bool(false), // keyword-only build default
    knowledge_auto_tag: bool(false),
    search_limit: clampedInt(1, 20, 5),
    excerpt_chars: clampedInt(100, 4000, 600),
    min_relative_score: z.number().catch(0.35).default(0.35),
    min_vector_similarity: z.number().catch(0.3).default(0.3),
    retrieval_rewrite: bool(false),
    retrieval_rerank: bool(false),

    // Utility AI
    utility_endpoint: str(''),
    utility_chat_model: str(''),
    utility_embedding_model: str(''),
    utility_timeout_s: clampedInt(1, 300, 30),

    // Leads
    lead_notify_emails: strArray([]),
    lead_webhook_url: str(''),

    // Memory
    collapse_old_tool_outputs: bool(true),
    summary_enabled: bool(true),
    summary_trigger_turns: clampedInt(1, 100, 8),

    // Outbound webhooks (event URL subscriptions)
    event_webhook_url: str(''),
  })
  .strip();

export type Settings = z.infer<typeof SettingsSchema>;

/** Validate a partial/raw settings object; returns a complete, clamped doc. */
export function normalizeSettings(raw: unknown): Settings {
  return SettingsSchema.parse(raw ?? {});
}

/** The default settings document. */
export function defaultSettings(): Settings {
  return SettingsSchema.parse({});
}
