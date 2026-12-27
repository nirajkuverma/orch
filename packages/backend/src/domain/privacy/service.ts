import { and, eq, inArray } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { sessions, leads } from '../../db/schema.js';

export interface EraseSelector {
  /** The widget-visible session id (sessions.public_id). */
  sessionPublicId?: string;
  /** A lead email — erases every session/lead tied to that address. */
  email?: string;
  /** A hashed IP — erases every session from that visitor. */
  ipHash?: string;
}

export interface EraseResult {
  sessionsDeleted: number;
  leadsDeleted: number;
}

/**
 * Erase a single widget visitor's activity within one workspace (a GDPR-style
 * "forget me"). Deleting a session cascades its messages, traces and tool runs;
 * leads are deleted explicitly because leads.session_id has no cascade. Scoped
 * to the workspace so one tenant can never erase another's data.
 */
export async function eraseVisitor(
  db: Database,
  workspaceId: string,
  selector: EraseSelector,
): Promise<EraseResult> {
  const sessionIds = new Set<string>();

  if (selector.sessionPublicId) {
    const rows = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(
        and(
          eq(sessions.workspaceId, workspaceId),
          eq(sessions.publicId, selector.sessionPublicId),
        ),
      );
    for (const r of rows) sessionIds.add(r.id);
  }

  if (selector.ipHash) {
    const rows = await db
      .select({ id: sessions.id })
      .from(sessions)
      .where(and(eq(sessions.workspaceId, workspaceId), eq(sessions.ipHash, selector.ipHash)));
    for (const r of rows) sessionIds.add(r.id);
  }

  if (selector.email) {
    const email = selector.email.toLowerCase();
    const rows = await db
      .select({ sessionId: leads.sessionId })
      .from(leads)
      .where(and(eq(leads.workspaceId, workspaceId), eq(leads.email, email)));
    for (const r of rows) if (r.sessionId) sessionIds.add(r.sessionId);
  }

  const ids = [...sessionIds];

  // Delete leads: those matching the email, plus any tied to a target session.
  let leadsDeleted = 0;
  if (selector.email) {
    const email = selector.email.toLowerCase();
    const matches = await db
      .select({ id: leads.id })
      .from(leads)
      .where(and(eq(leads.workspaceId, workspaceId), eq(leads.email, email)));
    if (matches.length > 0) {
      await db
        .delete(leads)
        .where(and(eq(leads.workspaceId, workspaceId), eq(leads.email, email)));
      leadsDeleted += matches.length;
    }
  }
  if (ids.length > 0) {
    const matches = await db
      .select({ id: leads.id })
      .from(leads)
      .where(and(eq(leads.workspaceId, workspaceId), inArray(leads.sessionId, ids)));
    if (matches.length > 0) {
      await db
        .delete(leads)
        .where(and(eq(leads.workspaceId, workspaceId), inArray(leads.sessionId, ids)));
      leadsDeleted += matches.length;
    }
  }

  // Delete the sessions themselves (messages/traces/tool_runs cascade).
  let sessionsDeleted = 0;
  if (ids.length > 0) {
    await db
      .delete(sessions)
      .where(and(eq(sessions.workspaceId, workspaceId), inArray(sessions.id, ids)));
    sessionsDeleted = ids.length;
  }

  return { sessionsDeleted, leadsDeleted };
}
