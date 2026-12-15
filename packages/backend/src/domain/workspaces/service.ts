import { randomBytes } from 'node:crypto';
import { eq } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { workspaces, workspaceMembers } from '../../db/schema.js';
import type { Role } from '@orch/shared';
import { SettingsService } from '../settings/service.js';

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
    return { id: ws!.id };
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
