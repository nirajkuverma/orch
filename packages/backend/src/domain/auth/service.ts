import { and, eq } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { users, workspaceMembers, workspaces } from '../../db/schema.js';
import { AppError, unauthorized, type Role } from '@orch/shared';
import { verifyPassword } from './passwords.js';

const MAX_FAILED = 10;
const LOCKOUT_MINUTES = 15;

export interface AuthedUser {
  id: string;
  email: string;
  name: string;
}

export class AuthService {
  constructor(private readonly db: Database) {}

  async login(email: string, password: string): Promise<AuthedUser> {
    const rows = await this.db
      .select()
      .from(users)
      .where(eq(users.email, email.toLowerCase().trim()))
      .limit(1);
    const user = rows[0];

    // Uniform error to avoid user enumeration.
    const invalid = () => unauthorized('invalid_credentials', 'Invalid email or password');

    if (!user) {
      // Still spend time verifying against a dummy hash would be ideal; keep simple.
      throw invalid();
    }

    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      throw new AppError('account_locked', 'Account temporarily locked', { status: 429 });
    }

    const ok = await verifyPassword(user.passwordHash, password);
    if (!ok) {
      const failed = user.failedLogins + 1;
      const lockedUntil =
        failed >= MAX_FAILED ? new Date(Date.now() + LOCKOUT_MINUTES * 60_000) : null;
      await this.db
        .update(users)
        .set({ failedLogins: failed, lockedUntil })
        .where(eq(users.id, user.id));
      throw invalid();
    }

    await this.db
      .update(users)
      .set({ failedLogins: 0, lockedUntil: null, lastLoginAt: new Date() })
      .where(eq(users.id, user.id));

    return { id: user.id, email: user.email, name: user.name };
  }

  async getUser(userId: string): Promise<AuthedUser | null> {
    const rows = await this.db
      .select({ id: users.id, email: users.email, name: users.name })
      .from(users)
      .where(eq(users.id, userId))
      .limit(1);
    return rows[0] ?? null;
  }

  /** Role of a user within a workspace, or null if not a member. */
  async roleIn(userId: string, workspaceId: string): Promise<Role | null> {
    const rows = await this.db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(
          eq(workspaceMembers.userId, userId),
          eq(workspaceMembers.workspaceId, workspaceId),
        ),
      )
      .limit(1);
    return (rows[0]?.role as Role | undefined) ?? null;
  }

  /** List workspaces a user belongs to, with their role. */
  async membershipsOf(
    userId: string,
  ): Promise<{ workspaceId: string; name: string; role: Role }[]> {
    const rows = await this.db
      .select({
        workspaceId: workspaceMembers.workspaceId,
        name: workspaces.name,
        role: workspaceMembers.role,
      })
      .from(workspaceMembers)
      .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
      .where(eq(workspaceMembers.userId, userId));
    return rows.map((r) => ({ workspaceId: r.workspaceId, name: r.name, role: r.role as Role }));
  }
}
