import type { ProviderStyle } from '@orch/shared';

/** A header row in a provider profile. */
export interface HeaderRow {
  key: string;
  value: string;
  enabled: boolean;
  is_secret?: boolean;
}

/** The response-mapping config (spec §7.4). Each field is a list of paths. */
export interface ResponseMap {
  style: ProviderStyle;
  id?: string[];
  text?: string[];
  calls?: string[];
  call_id?: string;
  call_name?: string;
  call_arguments?: string;
  reasoning?: string[];
  usage_in?: string[];
  usage_out?: string[];
  error?: string[];
}

/** A normalized tool call extracted from a provider response. */
export interface NormalizedCall {
  call_id: string;
  name: string;
  arguments: string;
}

/** The normalized provider response (spec §7.4). */
export interface NormalizedResponse {
  id?: string;
  text?: string;
  calls: NormalizedCall[];
  reasoning: unknown[];
  usage_in?: number;
  usage_out?: number;
  usage_estimated: boolean;
  error?: string;
  http_status: number;
  latency_ms: number;
  raw: unknown;
}
