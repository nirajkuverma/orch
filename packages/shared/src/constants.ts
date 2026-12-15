/** Admin workspace roles, ordered from most to least privileged. */
export const ROLES = ['owner', 'admin', 'editor', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

/** Rank used for "role at least X" checks. Higher = more privileged. */
export const ROLE_RANK: Record<Role, number> = {
  owner: 3,
  admin: 2,
  editor: 1,
  viewer: 0,
};

export function roleAtLeast(role: Role, min: Role): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[min];
}

/** Loop stop / failure codes returned to the widget (spec §8.6). */
export const FAILURE_CODES = [
  'provider_error',
  'provider_not_configured',
  'empty_response',
  'max_rounds',
  'max_seconds',
  'max_output_tokens',
  'daily_token_cap',
  'session_busy',
  'session_closed',
  'rate_limited',
] as const;
export type FailureCode = (typeof FAILURE_CODES)[number];

/** Provider request/response styles (spec §7). */
export const PROVIDER_STYLES = ['responses', 'chat', 'messages'] as const;
export type ProviderStyle = (typeof PROVIDER_STYLES)[number];

/** Conversation item types (spec §4 messages). */
export const ITEM_TYPES = [
  'message',
  'function_call',
  'function_call_output',
  'reasoning',
] as const;
export type ItemType = (typeof ITEM_TYPES)[number];

export const DOCUMENT_STATUSES = [
  'uploaded',
  'processing',
  'ready',
  'failed',
  'disabled',
] as const;
export type DocumentStatus = (typeof DOCUMENT_STATUSES)[number];

export const SESSION_STATUSES = ['active', 'closed', 'flagged'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];
