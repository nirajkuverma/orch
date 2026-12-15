export interface NormalizedCall {
  call_id: string;
  name: string;
  arguments: string;
}

/** The structured result envelope sent back to the model (spec §9.3). */
export type ToolEnvelope =
  | { ok: true; result: unknown }
  | { ok: false; error: string; details?: string[]; status?: number };

/** Gating config (spec §9.4). */
export interface Gating {
  min_turn?: number;
  hide_after_turn?: number;
  require_flags?: string[];
  require_any_flag?: string[];
}

/** Per-call runtime context passed to handlers. */
export interface ToolContext {
  workspaceId: string;
  sessionId: string;
  turnNo: number;
  pageUrl?: string;
  locale?: string;
  flags: Record<string, unknown>;
  /** Hosts allowlisted for webhook SSRF (from settings). */
  allowHosts?: string[];
}

/** A built-in handler. Returns a JSON-serializable result or throws. */
export type BuiltinHandler = (
  args: Record<string, unknown>,
  ctx: ToolContext,
) => Promise<unknown>;

export type BuiltinRegistry = Record<string, BuiltinHandler>;

export interface RunParams {
  workspaceId: string;
  call: NormalizedCall;
  /** Tool names offered to the model this round (for the "available" list). */
  offeredToolNames: string[];
  ctx: ToolContext;
  builtins: BuiltinRegistry;
  /** When set, the tool is not actually run; this value is returned (test mode). */
  mock?: { result?: unknown };
  /** Persist to tool_runs and update failure counters. Default true. Test box: false. */
  persist?: boolean;
}

export interface RunOutput {
  envelope: ToolEnvelope;
  durationMs: number;
  isMock: boolean;
  toolVersion?: number;
}
