import { randomBytes } from 'node:crypto';
import { and, eq, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import type { Database } from '../../db/client.js';
import { workspaces, workspaceMembers, tools, users, auditLog } from '../../db/schema.js';
import type { Role } from '@orch/shared';
import { SettingsService } from '../settings/service.js';
import { BUILTIN_DEFINITIONS } from '../tools/builtins.js';
import { deletePrefix } from '../../lib/storage.js';

export class WorkspaceService {
  constructor(private readonly db: Database) {}

  async create(input: {
    name: string;
    slug: string;
    timezone?: string;
    ownerUserId: string;
  }): Promise<{ id: string }> {
    const ipSalt = randomBytes(32).toString('base64');
    // MySQL has no RETURNING: generate the id up front so we can reference it.
    const id = uuidv7();
    await this.db.insert(workspaces).values({
      id,
      name: input.name,
      slug: input.slug,
      timezone: input.timezone ?? 'UTC',
      ipSalt,
    });

    await this.db.insert(workspaceMembers).values({
      workspaceId: id,
      userId: input.ownerUserId,
      role: 'owner',
    });

    await new SettingsService(this.db).ensureDefaults(id);
    await this.seedBuiltinTools(id);
    return { id };
  }

  /** Seed the built-in tool rows (spec §9.1) so the loop can offer and run them. */
  private async seedBuiltinTools(workspaceId: string): Promise<void> {
    let sort = 0;
    for (const def of Object.values(BUILTIN_DEFINITIONS)) {
      await this.db
        .insert(tools)
        .values({
          workspaceId,
          name: def.name,
          description: def.description ?? '',
          parametersSchemaJson: def.parametersSchema,
          kind: 'builtin',
          builtinHandler: def.builtinHandler,
          receivesPii: def.receivesPii ?? false,
          sideEffects: def.sideEffects ?? false,
          sortOrder: sort++,
        })
        // No-op on the (workspace_id, name) unique conflict = "do nothing".
        .onDuplicateKeyUpdate({ set: { name: sql`name` } });
    }
  }

  async addMember(workspaceId: string, userId: string, role: Role): Promise<void> {
    await this.db
      .insert(workspaceMembers)
      .values({ workspaceId, userId, role })
      .onDuplicateKeyUpdate({ set: { role } });
  }

  async get(workspaceId: string) {
    const rows = await this.db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1);
    return rows[0] ?? null;
  }

  /** Members of a workspace with their user details, for the admin UI. */
  async listMembers(
    workspaceId: string,
  ): Promise<{ userId: string; email: string; name: string; role: string }[]> {
    return this.db
      .select({
        userId: workspaceMembers.userId,
        email: users.email,
        name: users.name,
        role: workspaceMembers.role,
      })
      .from(workspaceMembers)
      .innerJoin(users, eq(users.id, workspaceMembers.userId))
      .where(eq(workspaceMembers.workspaceId, workspaceId));
  }

  /** Add an existing user (looked up by email) to a workspace with a role. */
  async addMemberByEmail(
    workspaceId: string,
    email: string,
    role: Role,
  ): Promise<{ added: boolean }> {
    const rows = await this.db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, email.toLowerCase()))
      .limit(1);
    const user = rows[0];
    if (!user) return { added: false };
    await this.addMember(workspaceId, user.id, role);
    return { added: true };
  }

  private async ownerCount(workspaceId: string): Promise<number> {
    const rows = await this.db
      .select({ n: sql<number>`count(*)` })
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.role, 'owner')));
    return Number(rows[0]?.n ?? 0);
  }

  /**
   * Remove a member from a workspace. Refuses to remove the last owner, which
   * would leave the workspace unmanageable.
   */
  async removeMember(workspaceId: string, userId: string): Promise<void> {
    const rows = await this.db
      .select({ role: workspaceMembers.role })
      .from(workspaceMembers)
      .where(
        and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)),
      )
      .limit(1);
    const member = rows[0];
    if (!member) return;
    if (member.role === 'owner' && (await this.ownerCount(workspaceId)) <= 1) {
      throw new Error('last_owner');
    }
    await this.db
      .delete(workspaceMembers)
      .where(
        and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)),
      );
  }

  /**
   * Delete a workspace (a "client") and everything it owns. The DB cascades
   * settings, keys, provider profiles, tools, knowledge (documents/chunks),
   * sessions (→ messages/traces/tool_runs), leads and members. Two things are
   * NOT cascaded and are cleaned up here: uploaded files on disk, and audit_log
   * rows (workspace_id has no FK so the audit trail survives a member leaving).
   */
  async delete(workspaceId: string): Promise<void> {
    await this.db.delete(workspaces).where(eq(workspaces.id, workspaceId));
    await this.db.delete(auditLog).where(eq(auditLog.workspaceId, workspaceId));
    // Files live under workspaces/{id}/… — remove the whole subtree.
    await deletePrefix(`workspaces/${workspaceId}`);
  }

  /** Workspace ids a user is an owner of, used to scope cross-tenant actions. */
  async ownedWorkspaceIds(userId: string): Promise<string[]> {
    const rows = await this.db
      .select({ workspaceId: workspaceMembers.workspaceId })
      .from(workspaceMembers)
      .where(and(eq(workspaceMembers.userId, userId), eq(workspaceMembers.role, 'owner')));
    return rows.map((r) => r.workspaceId);
  }

  /** Workspaces where `userId` is the ONLY owner — deleting them would orphan it. */
  async soleOwnerWorkspaceIds(userId: string): Promise<string[]> {
    const owned = await this.ownedWorkspaceIds(userId);
    const sole: string[] = [];
    for (const wsId of owned) {
      if ((await this.ownerCount(wsId)) <= 1) sole.push(wsId);
    }
    return sole;
  }

  /** All workspace ids a user belongs to (any role). */
  async memberWorkspaceIds(userId: string): Promise<string[]> {
    const rows = await this.db
      .select({ workspaceId: workspaceMembers.workspaceId })
      .from(workspaceMembers)
      .where(eq(workspaceMembers.userId, userId));
    return rows.map((r) => r.workspaceId);
  }
}
