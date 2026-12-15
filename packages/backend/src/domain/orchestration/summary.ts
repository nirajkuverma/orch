import { eq, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { sessions, messages } from '../../db/schema.js';
import type { Utility } from '../utility-ai/client.js';

const SYSTEM = [
  'You summarise a customer-support chat for the assistant to remember.',
  'Write at most 120 words, third person, only durable facts (who the visitor is,',
  'what they asked, what was answered, any commitments). No preamble, no markdown.',
].join(' ');

/**
 * Conversation summary (spec §8.5). Summarises turns that have fallen outside
 * the stateless window so the loop can prepend a short memory instead of the
 * full history. Never inlined into messages and never deletes anything; it only
 * updates session.summary. A no-op when the utility endpoint is unconfigured
 * (complete() returns null) or there is nothing out of window yet.
 */
export async function summarizeSession(
  db: Database,
  utility: Utility,
  sessionId: string,
  historyWindow: number,
): Promise<string | null> {
  const session = await db.query.sessions.findFirst({
    where: (s, { eq: e }) => e(s.id, sessionId),
  });
  if (!session) return null;

  const window = Math.max(2, historyWindow);
  const cutoff = session.turnCount - window;
  if (cutoff < 1) return null; // nothing out of window yet

  const rows = await db
    .select()
    .from(messages)
    .where(eq(messages.sessionId, sessionId))
    .orderBy(messages.seq);

  const transcript = rows
    .filter(
      (r) =>
        r.turnNo <= cutoff &&
        r.itemType === 'message' &&
        (r.role === 'user' || r.role === 'assistant'),
    )
    .map((r) => `${r.role === 'user' ? 'Visitor' : 'Assistant'}: ${r.content ?? ''}`)
    .join('\n');
  if (!transcript.trim()) return null;

  const prior = session.summary ? `Existing summary:\n${session.summary}\n\n` : '';
  const summary = await utility.complete(SYSTEM, `${prior}Conversation so far:\n${transcript}`);
  if (!summary) return null;

  const trimmed = summary.split(/\s+/).slice(0, 120).join(' ');
  await db
    .update(sessions)
    .set({ summary: trimmed, stateJson: sql`${sessions.stateJson}` })
    .where(eq(sessions.id, sessionId));
  return trimmed;
}
