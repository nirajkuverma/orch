import { randomBytes } from 'node:crypto';
import { eq, sql } from 'drizzle-orm';
import { uuidv7 } from 'uuidv7';
import type { Database } from '../../db/client.js';
import { workspaces, workspaceMembers, tools } from '../../db/schema.js';
import type { Role } from '@orch/shared';
import { SettingsService } from '../settings/service.js';
import { BUILTIN_DEFINITIONS } from '../tools/builtins.js';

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
}
