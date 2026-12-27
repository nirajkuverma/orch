import { and, eq, gte, lte, sql, desc } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { sessions, leads, messages } from '../../db/schema.js';

export interface SummaryRange {
  from?: Date;
  to?: Date;
}

export interface Summary {
  sessions: number;
  flagged: number;
  tokensIn: number;
  tokensOut: number;
  costMicros: number;
  leads: number;
}

/** Reporting & token/cost accounting (spec §15.3). All figures are per-workspace. */
export class ReportsService {
  constructor(private readonly db: Database) {}

  async summary(workspaceId: string, range: SummaryRange = {}): Promise<Summary> {
    const conds = [eq(sessions.workspaceId, workspaceId)];
    if (range.from) conds.push(gte(sessions.createdAt, range.from));
    if (range.to) conds.push(lte(sessions.createdAt, range.to));

    const rows = await this.db
      .select({
        sessions: sql<number>`count(*)`,
        flagged: sql<number>`sum(case when ${sessions.status} = 'flagged' then 1 else 0 end)`,
        tokensIn: sql<number>`coalesce(sum(${sessions.tokensIn}),0)`,
        tokensOut: sql<number>`coalesce(sum(${sessions.tokensOut}),0)`,
        costMicros: sql<number>`coalesce(sum(${sessions.costMicros}),0)`,
      })
      .from(sessions)
      .where(and(...conds));
    const r = rows[0];

    const leadConds = [eq(leads.workspaceId, workspaceId)];
    if (range.from) leadConds.push(gte(leads.createdAt, range.from));
    if (range.to) leadConds.push(lte(leads.createdAt, range.to));
    const leadRows = await this.db
      .select({ n: sql<number>`count(*)` })
      .from(leads)
      .where(and(...leadConds));

    return {
      sessions: Number(r?.sessions ?? 0),
      flagged: Number(r?.flagged ?? 0),
      tokensIn: Number(r?.tokensIn ?? 0),
      tokensOut: Number(r?.tokensOut ?? 0),
      costMicros: Number(r?.costMicros ?? 0),
      leads: Number(leadRows[0]?.n ?? 0),
    };
  }

  /**
   * Unanswered questions (spec §15.3): the visitor's last message in sessions
   * that ended flagged (fallback/stop) — a signal for missing knowledge.
   */
  async unanswered(workspaceId: string, limit = 50): Promise<{ sessionId: string; question: string; at: Date }[]> {
    // MySQL has no DISTINCT ON: take the visitor's highest-seq (last) message
    // in each flagged session via a correlated max-seq subquery.
    const [rows] = (await this.db.execute(sql`
      select m.session_id as session_id, m.content as question, m.created_at as at
      from ${messages} m
      join ${sessions} s on s.id = m.session_id
      where s.workspace_id = ${workspaceId}
        and s.status = 'flagged'
        and m.item_type = 'message'
        and m.role = 'user'
        and m.seq = (
          select max(m2.seq) from ${messages} m2
          where m2.session_id = m.session_id
            and m2.item_type = 'message'
            and m2.role = 'user'
        )
      order by m.created_at desc
      limit ${limit}
    `)) as unknown as [{ session_id: string; question: string; at: Date }[], unknown];
    return rows.map((r) => ({
      sessionId: r.session_id,
      question: r.question,
      at: r.at,
    }));
  }

  /** Recent sessions for the Conversations list (spec §14). */
  async recentSessions(workspaceId: string, limit = 50) {
    return this.db
      .select()
      .from(sessions)
      .where(eq(sessions.workspaceId, workspaceId))
      .orderBy(desc(sessions.lastActivityAt))
      .limit(limit);
  }
}
