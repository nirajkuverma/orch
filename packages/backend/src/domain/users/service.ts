import { eq } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { users, adminSessions, auditLog } from '../../db/schema.js';

/** Admin login accounts (people with dashboard access), as opposed to widget
 * visitors or workspaces. */
export class UsersService {
  constructor(private readonly db: Database) {}

  async getByEmail(email: string): Promise<{ id: string; email: string; name: string } | null> {
    const rows = await this.db
      .select({ id: users.id, email: users.email, name: users.name })
      .from(users)
      .where(eq(users.email, email.toLowerCase()))
      .limit(1);
    return rows[0] ?? null;
  }

  /**
   * Delete a login account. Workspace memberships cascade via FK. Admin sessions
   * (no FK) are removed so the account cannot keep using an existing cookie.
   * `purgeAudit` also deletes the audit-log entries recording what this user did;
   * by default those are kept, because the audit trail is a historical record
   * and its user_id has no FK precisely so it can outlive the account.
   */
  async deleteUser(userId: string, opts: { purgeAudit?: boolean } = {}): Promise<void> {
    await this.db.delete(adminSessions).where(eq(adminSessions.userId, userId));
    if (opts.purgeAudit) {
      await this.db.delete(auditLog).where(eq(auditLog.userId, userId));
    }
    await this.db.delete(users).where(eq(users.id, userId));
  }
}
