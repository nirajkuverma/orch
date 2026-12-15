import type { Database } from '../../db/client.js';
import { auditLog } from '../../db/schema.js';

export interface AuditEntry {
  workspaceId?: string | null;
  userId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  diff?: unknown;
  ipHash?: string | null;
}

export class AuditService {
  constructor(private readonly db: Database) {}

  async record(entry: AuditEntry): Promise<void> {
    await this.db.insert(auditLog).values({
      workspaceId: entry.workspaceId ?? null,
      userId: entry.userId ?? null,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      diffJson: entry.diff ?? null,
      ipHash: entry.ipHash ?? null,
    });
  }
}
