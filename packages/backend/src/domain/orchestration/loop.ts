import { eq, sql } from 'drizzle-orm';
import type { FailureCode, ProviderStyle } from '@orch/shared';
import type { Database } from '../../db/client.js';
import { sessions, messages, traces, tools as toolsTable, providerProfiles } from '../../db/schema.js';
import type { ProviderService } from '../provider/service.js';
import type { SettingsService } from '../settings/service.js';
import { ToolRunner } from '../tools/runner.js';
import { toolIsOffered } from '../tools/gating.js';
import { getBuiltins } from '../tools/builtins.js';
import type { Gating } from '../tools/types.js';
import { callProvider } from '../provider/adapter.js';
import { buildContext, type ConvItem } from './context.js';
import { buildInstructions, buildToolsList, type ToolDef } from './instructions.js';
import { filterOutput } from './outputFilter.js';
import { updateConsent, type ConsentState } from './consent.js';
import { withSessionLock } from '../../lib/locks.js';
import { emitEventDetached } from '../../lib/events.js';
import { enqueueSummary } from '../../lib/queue.js';
import { logger } from '../../lib/logging.js';

export interface TurnDeps {
  db: Database;
  provider: ProviderService;
  settings: SettingsService;
}

export interface TurnInput {
  workspaceId: string;
  sessionId: string;
  text: string;
  pageUrl?: string;
  locale?: string;
}

export interface TurnResult {
  ok: boolean;
  code?: FailureCode;
  reply: string;
  tokensIn: number;
  tokensOut: number;
  rounds: number;
  /** HTTP status hint for the public route (default 200). */
  status?: number;
}

/**
 * Run one visitor turn (spec §8.1). Holds a per-session lock for the whole turn
 * so a second concurrent message fails fast as session_busy. Detects consent on
 * the visitor text, stores the user item, then runs the bounded tool loop:
 * build context -> provider send -> trace -> store reasoning before calls ->
 * run tools in order -> next round; on no calls, filter and store the answer.
 */
export async function runTurn(deps: TurnDeps, input: TurnInput): Promise<TurnResult> {
  const settings = await deps.settings.get(input.workspaceId);
  const lockTtl = 60_000; // refined below once the profile is known

  // Fetch the active profile up front: without one there is nothing to run.
  const profile = await deps.provider.getActive(input.workspaceId);
  if (!profile) {
    return {
      ok: false,
      code: 'provider_not_configured',
      reply: settings.off_message,
      tokensIn: 0,
      tokensOut: 0,
      rounds: 0,
    };
  }

  const ttl = Math.max(lockTtl, (profile.maxSeconds + 15) * 1000);
  return withSessionLock(input.sessionId, ttl, () => runLocked(deps, input, profile, settings));
}

async function runLocked(
  deps: TurnDeps,
  input: TurnInput,
  profile: typeof providerProfiles.$inferSelect,
  settings: Awaited<ReturnType<SettingsService['get']>>,
): Promise<TurnResult> {
  const { db } = deps;
  const style = profile.style as ProviderStyle;

  const session = await db.query.sessions.findFirst({
    where: (s, { eq: e }) => e(s.id, input.sessionId),
  });
  if (!session || session.workspaceId !== input.workspaceId) {
    return fail('session_closed', settings.off_message, 410);
  }
  if (session.status === 'closed') {
    return fail('session_closed', settings.off_message, 410);
  }

  const turnNo = session.turnCount + 1;
  if (session.turnCount >= settings.max_messages_per_session) {
    await db.update(sessions).set({ status: 'closed' }).where(eq(sessions.id, session.id));
    return fail('session_closed', settings.off_message, 410);
  }

  // Server-side consent detection on the visitor's own text (§10.5).
  let state = (session.stateJson ?? {}) as ConsentState;
  state = updateConsent(state, input.text);

  // Running conversation items (mirrors DB so we need not re-query each round).
  const existing = await db
    .select()
    .from(messages)
    .where(eq(messages.sessionId, session.id))
    .orderBy(messages.seq);
  const items: ConvItem[] = existing.map(rowToItem);
  let seq = (existing.at(-1)?.seq ?? 0) + 1;

  const runner = new ToolRunner(db);
  const builtins = getBuiltins();
  let tokensIn = 0;
  let tokensOut = 0;
  let toolCallCount = 0;
  const startedAt = Date.now();

  // Store the visitor message.
  await storeItem({ itemType: 'message', role: 'user', content: input.text });

  // Load enabled tools once; gating is re-evaluated per round.
  const enabledTools = await db
    .select()
    .from(toolsTable)
    .where(eq(toolsTable.workspaceId, input.workspaceId))
    .orderBy(toolsTable.sortOrder);

  for (let round = 1; round <= profile.maxRounds; round++) {
    const lastRound = round === profile.maxRounds;
    const flags = state as Record<string, unknown>;

    const offered = lastRound
      ? []
      : enabledTools.filter(
          (t) => t.isEnabled && toolIsOffered(t.gatingJson as Gating, turnNo, flags),
        );
    const offeredNames = offered.map((t) => t.name);
    const toolDefs: ToolDef[] = offered.map((t) => ({
      name: t.name,
      description: t.description,
      parameters: t.parametersSchemaJson as object,
    }));

    const instructions = buildInstructions(profile.instructions, session.summary, {
      pageUrl: input.pageUrl,
      locale: input.locale,
    });
    const vars = {
      instructions,
      input: buildContext({
        items,
        style,
        currentTurn: turnNo,
        historyWindow: profile.historyWindow,
        collapseOldToolOutputs: settings.collapse_old_tool_outputs,
      }),
      tools: buildToolsList(toolDefs, style),
      max_output_tokens: profile.maxOutputTokens,
      session_id: session.publicId,
      previous_response_id: session.previousResponseId ?? undefined,
    };

    const { profile: runtime, secrets } = await deps.provider.toRuntime(input.workspaceId, profile);
    let response;
    let trace;
    try {
      const res = await callProvider(runtime, vars, secrets);
      response = res.response;
      trace = res.trace;
    } catch (e) {
      logger.error({ err: (e as Error).message }, 'provider call failed');
      return stop('provider_error');
    }

    tokensIn += response.usage_in ?? 0;
    tokensOut += response.usage_out ?? 0;

    await db.insert(traces).values({
      sessionId: session.id,
      turnNo,
      roundNo: round,
      requestJson: trace as unknown as Record<string, unknown>,
      responseJson: {
        text: response.text,
        calls: response.calls,
        error: response.error,
      } as Record<string, unknown>,
      httpStatus: response.http_status,
      latencyMs: response.latency_ms,
      tokensIn: response.usage_in,
      tokensOut: response.usage_out,
      error: response.error,
    });

    if (response.error || response.http_status < 200 || response.http_status >= 300) {
      return stop('provider_error');
    }
    if (Date.now() - startedAt > profile.maxSeconds * 1000) {
      return stop('max_seconds');
    }
    if (response.id) session.previousResponseId = response.id;

    // No tool calls → final answer.
    if (response.calls.length === 0) {
      const text = (response.text ?? '').trim();
      if (!text) return stop('empty_response');
      const filtered = filterOutput(text, {
        blockedPhrases: settings.blocked_phrases,
        allowedLinkDomains: settings.allowed_link_domains,
        instructions,
      });
      if (filtered.flags.prompt_leak) {
        logger.warn({ sessionId: session.id }, 'prompt leak detected; serving fallback');
        await storeItem({ itemType: 'message', role: 'assistant', content: settings.fallback_message });
        await finalize('flagged');
        return result(false, 'provider_error', settings.fallback_message);
      }
      await storeItem({
        itemType: 'message',
        role: 'assistant',
        content: filtered.stored,
        tokensOut: response.usage_out,
      });
      await finalize('active');
      // Token saving (§8.5): once the conversation is long enough, schedule an
      // out-of-band summary so later turns send a short memory, not the history.
      if (settings.summary_enabled && turnNo >= settings.summary_trigger_turns) {
        void enqueueSummary({
          sessionId: session.id,
          workspaceId: input.workspaceId,
          historyWindow: profile.historyWindow,
        }).catch((e) => logger.warn({ err: (e as Error).message }, 'enqueue summary failed'));
      }
      return result(true, undefined, filtered.display);
    }

    // Tool calls. Enforce the per-turn tool-call budget.
    if (toolCallCount + response.calls.length > profile.maxToolCalls) {
      return stop('max_rounds');
    }

    // Store reasoning for this turn before the calls (§8.1 replay order).
    for (const r of response.reasoning) {
      await storeItem({ itemType: 'reasoning', payload: r });
    }

    for (const call of response.calls) {
      await storeItem({
        itemType: 'function_call',
        callId: call.call_id,
        toolName: call.name,
        content: call.arguments,
      });
      const out = await runner.run({
        workspaceId: input.workspaceId,
        call,
        offeredToolNames: offeredNames,
        ctx: {
          workspaceId: input.workspaceId,
          sessionId: session.id,
          turnNo,
          pageUrl: input.pageUrl,
          locale: input.locale,
          flags: state as Record<string, unknown>,
          allowHosts: settings.provider_host_allowlist,
        },
        builtins,
      });
      toolCallCount++;
      await storeItem({
        itemType: 'function_call_output',
        callId: call.call_id,
        toolName: call.name,
        content: JSON.stringify(out.envelope),
      });
    }
  }

  return stop('max_rounds');

  // ── helpers (closures over the turn) ──────────────────────────────────────
  async function storeItem(item: {
    itemType: ConvItem['itemType'];
    role?: string;
    callId?: string;
    toolName?: string;
    content?: string;
    payload?: unknown;
    tokensOut?: number;
  }): Promise<void> {
    const thisSeq = seq++;
    items.push({
      turnNo,
      seq: thisSeq,
      itemType: item.itemType,
      role: item.role ?? null,
      callId: item.callId ?? null,
      toolName: item.toolName ?? null,
      content: item.content ?? null,
      payload: item.payload,
    });
    await db.insert(messages).values({
      sessionId: session!.id,
      turnNo,
      seq: thisSeq,
      itemType: item.itemType,
      role: item.role,
      callId: item.callId,
      toolName: item.toolName,
      content: item.content,
      payloadJson: item.payload as Record<string, unknown> | undefined,
      tokensOut: item.tokensOut,
    });
  }

  async function finalize(status: 'active' | 'flagged'): Promise<void> {
    const priceMicros =
      Math.round((tokensIn / 1_000_000) * profile.priceInPerMillion * 1_000_000) +
      Math.round((tokensOut / 1_000_000) * profile.priceOutPerMillion * 1_000_000);
    await db
      .update(sessions)
      .set({
        turnCount: turnNo,
        status,
        stateJson: sql`${JSON.stringify(state)}::jsonb`,
        summary: session!.summary,
        previousResponseId: session!.previousResponseId,
        tokensIn: sql`${sessions.tokensIn} + ${tokensIn}`,
        tokensOut: sql`${sessions.tokensOut} + ${tokensOut}`,
        costMicros: sql`${sessions.costMicros} + ${priceMicros}`,
        lastActivityAt: new Date(),
      })
      .where(eq(sessions.id, session!.id));
  }

  async function stop(code: FailureCode): Promise<TurnResult> {
    await storeItem({ itemType: 'message', role: 'assistant', content: settings.fallback_message });
    await finalize('flagged');
    emitEventDetached(db, input.workspaceId, 'session.flagged', {
      sessionId: session!.id,
      code,
    });
    return result(false, code, settings.fallback_message);
  }

  function result(ok: boolean, code: FailureCode | undefined, reply: string): TurnResult {
    return { ok, code, reply, tokensIn, tokensOut, rounds: turnNo, status: 200 };
  }

  function fail(code: FailureCode, reply: string, status: number): TurnResult {
    return { ok: false, code, reply, tokensIn: 0, tokensOut: 0, rounds: 0, status };
  }
}

function rowToItem(r: typeof messages.$inferSelect): ConvItem {
  return {
    turnNo: r.turnNo,
    seq: r.seq,
    itemType: r.itemType as ConvItem['itemType'],
    role: r.role,
    callId: r.callId,
    toolName: r.toolName,
    content: r.content,
    payload: r.payloadJson,
  };
}
