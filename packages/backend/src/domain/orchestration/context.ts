import type { ProviderStyle } from '@orch/shared';

/** A stored conversation item, flattened from the `messages` row. */
export interface ConvItem {
  turnNo: number;
  seq: number;
  itemType: 'message' | 'function_call' | 'function_call_output' | 'reasoning';
  role?: string | null;
  callId?: string | null;
  toolName?: string | null;
  content?: string | null;
  payload?: unknown;
}

export interface BuildContextParams {
  items: ConvItem[];
  style: ProviderStyle;
  currentTurn: number;
  historyWindow: number;
  summary?: string | null;
  collapseOldToolOutputs: boolean;
}

const COLLAPSED_STUB = '(earlier tool result omitted to save context)';

/**
 * Build the provider `input` array (spec §8.3). Keeps the last `history_window`
 * turns (min 2), prepends any rolling summary as context, repairs call/output
 * pairs left dangling by the window, replays reasoning for the current turn
 * only, collapses old tool outputs, and shapes items for the provider style.
 */
export function buildContext(params: BuildContextParams): unknown[] {
  const window = Math.max(2, params.historyWindow);
  const minTurn = Math.max(1, params.currentTurn - window + 1);

  // 1. Window by turn.
  let items = params.items.filter((i) => i.turnNo >= minTurn);

  // 2. Reasoning only for the current turn.
  items = items.filter((i) => i.itemType !== 'reasoning' || i.turnNo === params.currentTurn);

  // 3. Repair call/output pairs: drop a call with no output and an output with
  //    no call within the window.
  const callIds = new Set(
    items.filter((i) => i.itemType === 'function_call' && i.callId).map((i) => i.callId),
  );
  const outIds = new Set(
    items.filter((i) => i.itemType === 'function_call_output' && i.callId).map((i) => i.callId),
  );
  items = items.filter((i) => {
    if (i.itemType === 'function_call') return i.callId && outIds.has(i.callId);
    if (i.itemType === 'function_call_output') return i.callId && callIds.has(i.callId);
    return true;
  });

  // 4. Collapse old tool outputs (keep the current turn's full).
  if (params.collapseOldToolOutputs) {
    items = items.map((i) =>
      i.itemType === 'function_call_output' && i.turnNo < params.currentTurn
        ? { ...i, content: JSON.stringify({ note: COLLAPSED_STUB }) }
        : i,
    );
  }

  items.sort((a, b) => a.seq - b.seq);

  // 5. Shape per style, prepending the summary as a user-visible context note.
  const summaryItem = params.summary?.trim()
    ? [{ role: 'user', text: `Conversation summary so far:\n${params.summary.trim()}` }]
    : [];

  switch (params.style) {
    case 'responses':
      return [...summaryItem.map(responsesSummary), ...shapeResponses(items)];
    case 'messages':
      return [...summaryItem.map(messagesSummary), ...shapeMessages(items)];
    case 'chat':
    default:
      return [...summaryItem.map(chatSummary), ...shapeChat(items)];
  }
}

// ── responses style ─────────────────────────────────────────────────────────
function responsesSummary(s: { text: string }): unknown {
  return { role: 'user', content: [{ type: 'input_text', text: s.text }] };
}
function shapeResponses(items: ConvItem[]): unknown[] {
  const out: unknown[] = [];
  for (const i of items) {
    if (i.itemType === 'message') {
      const type = i.role === 'assistant' ? 'output_text' : 'input_text';
      out.push({ role: i.role ?? 'user', content: [{ type, text: i.content ?? '' }] });
    } else if (i.itemType === 'function_call') {
      out.push({
        type: 'function_call',
        call_id: i.callId,
        name: i.toolName,
        arguments: i.content ?? '{}',
      });
    } else if (i.itemType === 'function_call_output') {
      out.push({ type: 'function_call_output', call_id: i.callId, output: i.content ?? '' });
    } else if (i.itemType === 'reasoning' && i.payload) {
      out.push(i.payload);
    }
  }
  return out;
}

// ── chat style ───────────────────────────────────────────────────────────────
function chatSummary(s: { text: string }): unknown {
  return { role: 'user', content: s.text };
}
function shapeChat(items: ConvItem[]): unknown[] {
  const out: unknown[] = [];
  let pendingCalls: { id: string; type: 'function'; function: { name: string; arguments: string } }[] = [];
  const flush = (): void => {
    if (pendingCalls.length) {
      out.push({ role: 'assistant', content: null, tool_calls: pendingCalls });
      pendingCalls = [];
    }
  };
  for (const i of items) {
    if (i.itemType === 'function_call') {
      pendingCalls.push({
        id: i.callId ?? '',
        type: 'function',
        function: { name: i.toolName ?? '', arguments: i.content ?? '{}' },
      });
      continue;
    }
    flush();
    if (i.itemType === 'message') {
      out.push({ role: i.role ?? 'user', content: i.content ?? '' });
    } else if (i.itemType === 'function_call_output') {
      out.push({ role: 'tool', tool_call_id: i.callId, content: i.content ?? '' });
    }
    // reasoning: chat style has no input slot; skip.
  }
  flush();
  return out;
}

// ── messages (Anthropic) style ────────────────────────────────────────────────
function messagesSummary(s: { text: string }): unknown {
  return { role: 'user', content: [{ type: 'text', text: s.text }] };
}
function shapeMessages(items: ConvItem[]): unknown[] {
  const out: unknown[] = [];
  let pendingUse: { type: 'tool_use'; id: string; name: string; input: unknown }[] = [];
  const flushUse = (): void => {
    if (pendingUse.length) {
      out.push({ role: 'assistant', content: pendingUse });
      pendingUse = [];
    }
  };
  for (const i of items) {
    if (i.itemType === 'function_call') {
      pendingUse.push({
        type: 'tool_use',
        id: i.callId ?? '',
        name: i.toolName ?? '',
        input: safeJson(i.content),
      });
      continue;
    }
    flushUse();
    if (i.itemType === 'message') {
      const type = 'text';
      out.push({ role: i.role ?? 'user', content: [{ type, text: i.content ?? '' }] });
    } else if (i.itemType === 'function_call_output') {
      out.push({
        role: 'user',
        content: [{ type: 'tool_result', tool_use_id: i.callId, content: i.content ?? '' }],
      });
    }
  }
  flushUse();
  return out;
}

function safeJson(s: string | null | undefined): unknown {
  if (!s) return {};
  try {
    return JSON.parse(s);
  } catch {
    return {};
  }
}
