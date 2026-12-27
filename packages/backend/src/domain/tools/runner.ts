import { and, eq, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { tools, toolRuns } from '../../db/schema.js';
import { SecretsService } from '../secrets/service.js';
import { validateArgs } from './validate.js';
import { callWebhook } from './webhook.js';
import type { RunParams, RunOutput, ToolEnvelope, ToolContext } from './types.js';

const AUTO_DISABLE_AFTER = 3;

/** Cap tool output (spec §9.3 step 5). */
export function capOutput(result: unknown, maxChars: number): unknown {
  const full = JSON.stringify(result);
  if (full.length <= maxChars) return result;
  // First pass: truncate long strings to 240 chars.
  const truncated = truncateStrings(result, 240);
  const after = JSON.stringify(truncated);
  if (after.length <= maxChars) return truncated;
  return { truncated: true, note: 'tool output too large; truncated' };
}

function truncateStrings(v: unknown, max: number): unknown {
  if (typeof v === 'string') return v.length > max ? v.slice(0, max) + '…' : v;
  if (Array.isArray(v)) return v.map((x) => truncateStrings(x, max));
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) out[k] = truncateStrings(val, max);
    return out;
  }
  return v;
}

/**
 * The tool runner (spec §9.3). Never throws into the loop: every failure
 * becomes a structured envelope the model can read and recover from.
 */
export class ToolRunner {
  private secrets: SecretsService;
  constructor(private readonly db: Database) {
    this.secrets = new SecretsService(db);
  }

  async run(params: RunParams): Promise<RunOutput> {
    const started = Date.now();
    const { workspaceId, call, ctx } = params;

    // 1. Find the tool among those offered this round, and enabled.
    const row = await this.db.query.tools.findFirst({
      where: (t, { and: a, eq: e }) => a(e(t.workspaceId, workspaceId), e(t.name, call.name)),
    });
    if (!row || !row.isEnabled || !params.offeredToolNames.includes(call.name)) {
      return this.finish(params, started, {
        ok: false,
        error: 'unknown_or_disabled_tool',
        details: params.offeredToolNames,
      });
    }

    // 2. Parse arguments.
    let args: unknown;
    try {
      args = call.arguments ? JSON.parse(call.arguments) : {};
    } catch {
      return this.finish(params, started, {
        ok: false,
        error: 'arguments_not_valid_json',
      }, row.version);
    }

    // 3. Validate against the schema (no coercion).
    const validation = validateArgs(row.parametersSchemaJson as object, args);
    if (!validation.ok) {
      return this.finish(
        params,
        started,
        { ok: false, error: 'invalid_arguments', details: validation.errors },
        row.version,
      );
    }
    const validArgs = validation.value as Record<string, unknown>;

    // Test mode: return the mock without running.
    if (params.mock) {
      return this.finish(
        params,
        started,
        { ok: true, result: params.mock.result ?? {} },
        row.version,
        true,
      );
    }

    // 4. Run the handler.
    let envelope: ToolEnvelope;
    try {
      if (row.kind === 'builtin') {
        const handler = params.builtins[row.builtinHandler ?? row.name];
        if (!handler) {
          envelope = { ok: false, error: 'tool_exception' };
        } else {
          const result = await handler(validArgs, ctx);
          envelope = { ok: true, result: capOutput(result, row.maxOutputChars) };
        }
      } else {
        envelope = await this.runWebhook(workspaceId, row, validArgs, ctx);
      }
    } catch {
      envelope = { ok: false, error: 'tool_exception' };
    }

    return this.finish(params, started, envelope, row.version);
  }

  private async runWebhook(
    workspaceId: string,
    row: typeof tools.$inferSelect,
    args: Record<string, unknown>,
    ctx: ToolContext,
  ): Promise<ToolEnvelope> {
    if (!row.webhookUrl) return { ok: false, error: 'tool_exception' };
    const secret = row.webhookSecretRef
      ? ((await this.secrets.resolve(workspaceId, row.webhookSecretRef)) ?? '')
      : '';
    const payload = {
      tool: row.name,
      call_id: undefined as string | undefined,
      arguments: args,
      context: {
        workspace_id: workspaceId,
        session_id: ctx.sessionId,
        turn_no: ctx.turnNo,
        page_url: ctx.pageUrl,
        locale: ctx.locale,
        flags: ctx.flags,
      },
    };
    const res = await callWebhook({
      url: row.webhookUrl,
      secret,
      payload,
      timeoutMs: row.timeoutMs,
      allowHosts: ctx.allowHosts,
    });
    if (!res.ok) {
      return { ok: false, error: res.error ?? 'tool_http_error', status: res.status };
    }
    return { ok: true, result: capOutput(res.json, row.maxOutputChars) };
  }

  /** Persist tool_runs, update failure counters, auto-disable after 3 fails. */
  private async finish(
    params: RunParams,
    started: number,
    envelope: ToolEnvelope,
    toolVersion?: number,
    isMock = false,
  ): Promise<RunOutput> {
    const durationMs = Date.now() - started;
    const ok = envelope.ok;

    // Test-box runs (persist=false) do not log or touch failure counters.
    if (params.persist === false) {
      return { envelope, durationMs, isMock, toolVersion };
    }

    await this.db.insert(toolRuns).values({
      sessionId: params.ctx.sessionId,
      callId: params.call.call_id,
      toolName: params.call.name,
      toolVersion,
      argsJson: safeParse(params.call.arguments),
      resultJson: envelope as unknown as Record<string, unknown>,
      ok,
      errorCode: ok ? null : (envelope as { error: string }).error,
      durationMs,
      isMock,
    });

    // Update consecutive failures / auto-disable (only for real runs that ran
    // the handler — not for validation/unknown-tool rejections, which are the
    // model's fault, and not for mocks).
    const ranHandler =
      !isMock &&
      (ok ||
        ['tool_timeout', 'tool_exception', 'tool_http_error'].includes(
          (envelope as { error?: string }).error ?? '',
        ));
    if (ranHandler) {
      if (ok) {
        await this.db
          .update(tools)
          .set({ consecutiveFailures: 0 })
          .where(and(eq(tools.workspaceId, params.workspaceId), eq(tools.name, params.call.name)));
      } else {
        const failCond = and(
          eq(tools.workspaceId, params.workspaceId),
          eq(tools.name, params.call.name),
        );
        await this.db
          .update(tools)
          .set({ consecutiveFailures: sql`${tools.consecutiveFailures} + 1` })
          .where(failCond);
        const [updated] = await this.db
          .select({ failures: tools.consecutiveFailures })
          .from(tools)
          .where(failCond)
          .limit(1);
        if (updated && updated.failures >= AUTO_DISABLE_AFTER) {
          await this.db
            .update(tools)
            .set({ isEnabled: false })
            .where(
              and(eq(tools.workspaceId, params.workspaceId), eq(tools.name, params.call.name)),
            );
        }
      }
    }

    return { envelope, durationMs, isMock, toolVersion };
  }
}

function safeParse(s: string): unknown {
  try {
    return s ? JSON.parse(s) : {};
  } catch {
    return { _raw: s };
  }
}
