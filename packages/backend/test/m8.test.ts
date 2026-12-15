import { describe, it, expect, beforeAll } from 'vitest';
import { eq } from 'drizzle-orm';
import { getHarness, type Harness } from './harness.js';
import { users, sessions, messages } from '../src/db/schema.js';
import { hashPassword } from '../src/domain/auth/passwords.js';
import { buildContext, type ConvItem } from '../src/domain/orchestration/context.js';
import { estimateTokens } from '../src/domain/knowledge/chunk.js';
import { summarizeSession } from '../src/domain/orchestration/summary.js';
import type { Utility } from '../src/domain/utility-ai/client.js';

let h: Harness;
let wsId: string;

beforeAll(async () => {
  h = await getHarness();
  const [u] = await h.db
    .insert(users)
    .values({ email: 'm8@example.com', name: 'm8', passwordHash: await hashPassword('password12345') })
    .returning({ id: users.id });
  const ws = await h.services.workspaces.create({ name: 'Tok', slug: `tok-${Date.now()}`, ownerUserId: u!.id });
  wsId = ws.id;
});

function conversation(turns: number): ConvItem[] {
  const items: ConvItem[] = [];
  let seq = 1;
  for (let t = 1; t <= turns; t++) {
    items.push({ turnNo: t, seq: seq++, itemType: 'message', role: 'user', content: `Question number ${t} about pricing and plans for my team.` });
    items.push({ turnNo: t, seq: seq++, itemType: 'message', role: 'assistant', content: `Answer number ${t}: the plan details are as follows for your team size.` });
  }
  return items;
}

describe('M8 — token saving', () => {
  it('ACCEPTANCE: a 30-turn conversation stays under the context budget with summaries', () => {
    const window = 4;
    const summary = 'The visitor is comparing team plans and pricing; the assistant has quoted the Business and Enterprise prices across earlier turns.';

    const ctx30 = buildContext({
      items: conversation(30),
      style: 'chat',
      currentTurn: 30,
      historyWindow: window,
      summary,
      collapseOldToolOutputs: true,
    });
    const ctx6 = buildContext({
      items: conversation(6),
      style: 'chat',
      currentTurn: 6,
      historyWindow: window,
      summary,
      collapseOldToolOutputs: true,
    });

    // The window bounds the context: 30 turns produces no more items than 6.
    expect(ctx30.length).toBe(ctx6.length);
    // summary note + window turns × 2 items.
    expect(ctx30.length).toBe(1 + window * 2);

    // And the serialized context stays well under a sane token budget.
    const tokens = estimateTokens(JSON.stringify(ctx30));
    expect(tokens).toBeLessThan(2000);
  });

  it('reasoning is never carried across turns', () => {
    const items: ConvItem[] = [
      { turnNo: 1, seq: 1, itemType: 'message', role: 'user', content: 'hi' },
      { turnNo: 1, seq: 2, itemType: 'reasoning', payload: { type: 'reasoning', id: 'r1' } },
      { turnNo: 1, seq: 3, itemType: 'message', role: 'assistant', content: 'hello' },
      { turnNo: 2, seq: 4, itemType: 'message', role: 'user', content: 'again' },
    ];
    const ctx = buildContext({
      items,
      style: 'responses',
      currentTurn: 2,
      historyWindow: 6,
      collapseOldToolOutputs: true,
    });
    // No reasoning item from turn 1 appears while on turn 2.
    expect(JSON.stringify(ctx)).not.toContain('reasoning');
  });

  it('summarizeSession stores a <=120 word summary of out-of-window turns', async () => {
    const [s] = await h.db
      .insert(sessions)
      .values({ workspaceId: wsId, publicId: `m8-${Date.now()}`, tokenHash: 'a'.repeat(64), turnCount: 12 })
      .returning({ id: sessions.id });
    let seq = 1;
    for (let t = 1; t <= 12; t++) {
      await h.db.insert(messages).values([
        { sessionId: s!.id, turnNo: t, seq: seq++, itemType: 'message', role: 'user', content: `q${t}` },
        { sessionId: s!.id, turnNo: t, seq: seq++, itemType: 'message', role: 'assistant', content: `a${t}` },
      ]);
    }

    const longText = Array.from({ length: 200 }, (_, i) => `word${i}`).join(' ');
    const mock: Utility = { complete: async () => longText };

    const summary = await summarizeSession(h.db, mock, s!.id, 4);
    expect(summary).toBeTruthy();
    expect(summary!.split(/\s+/).length).toBeLessThanOrEqual(120);

    const row = await h.db.select().from(sessions).where(eq(sessions.id, s!.id));
    expect(row[0]!.summary).toBe(summary);
  });

  it('summarizeSession is a no-op when nothing is out of window', async () => {
    const [s] = await h.db
      .insert(sessions)
      .values({ workspaceId: wsId, publicId: `m8b-${Date.now()}`, tokenHash: 'b'.repeat(64), turnCount: 2 })
      .returning({ id: sessions.id });
    const mock: Utility = { complete: async () => 'should not be used' };
    const summary = await summarizeSession(h.db, mock, s!.id, 6);
    expect(summary).toBeNull();
  });
});
