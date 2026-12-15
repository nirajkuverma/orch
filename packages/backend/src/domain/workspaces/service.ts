import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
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
    const [ws] = await this.db
      .insert(workspaces)
      .values({
        name: input.name,
        slug: input.slug,
        timezone: input.timezone ?? 'UTC',
        ipSalt,
      })
      .returning({ id: workspaces.id });

    await this.db.insert(workspaceMembers).values({
      workspaceId: ws!.id,
      userId: input.ownerUserId,
      role: 'owner',
    });

    await new SettingsService(this.db).ensureDefaults(ws!.id);
    await this.seedBuiltinTools(ws!.id);
    return { id: ws!.id };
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
        .onConflictDoNothing();
    }
  }

  async addMember(workspaceId: string, userId: string, role: Role): Promise<void> {
    await this.db
      .insert(workspaceMembers)
      .values({ workspaceId, userId, role })
      .onConflictDoUpdate({
        target: [workspaceMembers.workspaceId, workspaceMembers.userId],
        set: { role },
      });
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
