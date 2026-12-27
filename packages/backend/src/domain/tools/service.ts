import { and, eq } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { AppError, badRequest, notFound } from '@orch/shared';
import type { Database } from '../../db/client.js';
import { insertReturning, selectById } from '../../db/returning.js';
import { tools, toolRevisions } from '../../db/schema.js';
import { SecretsService } from '../secrets/service.js';
import type { Gating } from './types.js';

const SLUG_RE = /^[a-z][a-z0-9_]{1,63}$/;

export interface ToolInput {
  name: string;
  description?: string;
  parametersSchema: object;
  kind: 'builtin' | 'webhook';
  builtinHandler?: string;
  webhookUrl?: string;
  timeoutMs?: number;
  maxOutputChars?: number;
  gating?: Gating;
  idempotent?: boolean;
  receivesPii?: boolean;
  sideEffects?: boolean;
  isEnabled?: boolean;
  sortOrder?: number;
}

export class ToolsService {
  private secrets: SecretsService;
  constructor(private readonly db: Database) {
    this.secrets = new SecretsService(db);
  }

  async list(workspaceId: string) {
    return this.db
      .select()
      .from(tools)
      .where(eq(tools.workspaceId, workspaceId))
      .orderBy(tools.sortOrder);
  }

  async get(workspaceId: string, id: string) {
    const rows = await this.db
      .select()
      .from(tools)
      .where(and(eq(tools.workspaceId, workspaceId), eq(tools.id, id)))
      .limit(1);
    return rows[0] ?? null;
  }

  private validate(input: ToolInput): void {
    if (!SLUG_RE.test(input.name)) {
      throw badRequest('invalid_tool_name', 'Tool name must be a lowercase slug');
    }
    if (input.kind === 'webhook' && !input.webhookUrl) {
      throw badRequest('webhook_url_required', 'Webhook tools need a webhook URL');
    }
  }

  async create(workspaceId: string, input: ToolInput, userId?: string) {
    this.validate(input);
    let webhookSecretRef: string | undefined;
    if (input.kind === 'webhook') {
      webhookSecretRef = `tool_${input.name}_secret`;
      await this.secrets.put(workspaceId, webhookSecretRef, randomBytes(32).toString('base64'), userId);
    }
    const row = await insertReturning(this.db, tools, {
      workspaceId,
      name: input.name,
      description: input.description ?? '',
      parametersSchemaJson: input.parametersSchema,
      kind: input.kind,
      builtinHandler: input.builtinHandler,
      webhookUrl: input.webhookUrl,
      webhookSecretRef,
      timeoutMs: input.timeoutMs ?? 10000,
      maxOutputChars: input.maxOutputChars ?? 6000,
      gatingJson: input.gating ?? {},
      idempotent: input.idempotent ?? false,
      receivesPii: input.receivesPii ?? false,
      sideEffects: input.sideEffects ?? false,
      isEnabled: input.isEnabled ?? true,
      sortOrder: input.sortOrder ?? 0,
      updatedBy: userId,
    });
    await this.saveRevision(row.id, 1, input, userId);
    return row;
  }

  async update(workspaceId: string, id: string, input: ToolInput, userId?: string) {
    const existing = await this.get(workspaceId, id);
    if (!existing) throw notFound('not_found', 'Tool not found');
    this.validate(input);
    const version = existing.version + 1;
    await this.db
      .update(tools)
      .set({
        name: input.name,
        description: input.description ?? '',
        parametersSchemaJson: input.parametersSchema,
        webhookUrl: input.webhookUrl,
        timeoutMs: input.timeoutMs ?? existing.timeoutMs,
        maxOutputChars: input.maxOutputChars ?? existing.maxOutputChars,
        gatingJson: input.gating ?? existing.gatingJson,
        idempotent: input.idempotent ?? existing.idempotent,
        receivesPii: input.receivesPii ?? existing.receivesPii,
        sideEffects: input.sideEffects ?? existing.sideEffects,
        isEnabled: input.isEnabled ?? existing.isEnabled,
        sortOrder: input.sortOrder ?? existing.sortOrder,
        // Re-enabling via update also resets the failure counter.
        consecutiveFailures: input.isEnabled ? 0 : existing.consecutiveFailures,
        version,
        updatedBy: userId,
        updatedAt: new Date(),
      })
      .where(and(eq(tools.workspaceId, workspaceId), eq(tools.id, id)));
    const row = await selectById(this.db, tools, id);
    await this.saveRevision(id, version, input, userId);
    return row;
  }

  async setEnabled(workspaceId: string, id: string, enabled: boolean) {
    const existing = await this.get(workspaceId, id);
    if (!existing) throw notFound('not_found', 'Tool not found');
    await this.db
      .update(tools)
      .set({ isEnabled: enabled, consecutiveFailures: enabled ? 0 : undefined })
      .where(and(eq(tools.workspaceId, workspaceId), eq(tools.id, id)));
    return selectById(this.db, tools, id);
  }

  async remove(workspaceId: string, id: string) {
    await this.db.delete(tools).where(and(eq(tools.workspaceId, workspaceId), eq(tools.id, id)));
  }

  async rotateSecret(workspaceId: string, id: string, userId?: string): Promise<string> {
    const row = await this.get(workspaceId, id);
    if (!row || row.kind !== 'webhook' || !row.webhookSecretRef) {
      throw new AppError('not_webhook', 'Not a webhook tool', { status: 400 });
    }
    const value = randomBytes(32).toString('base64');
    await this.secrets.put(workspaceId, row.webhookSecretRef, value, userId);
    return value; // shown once
  }

  private async saveRevision(toolId: string, version: number, input: ToolInput, userId?: string) {
    await this.db.insert(toolRevisions).values({
      toolId,
      version,
      payloadJson: input as unknown as Record<string, unknown>,
      savedBy: userId,
    });
  }

  async revisions(toolId: string) {
    return this.db
      .select()
      .from(toolRevisions)
      .where(eq(toolRevisions.toolId, toolId))
      .orderBy(toolRevisions.version);
  }
}
