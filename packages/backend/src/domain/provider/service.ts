import { and, eq, ne } from 'drizzle-orm';
import { extractPlaceholders, AppError, badRequest } from '@orch/shared';
import type { Database } from '../../db/client.js';
import { insertReturning, selectById } from '../../db/returning.js';
import { providerProfiles, providerProfileRevisions } from '../../db/schema.js';
import { SecretsService } from '../secrets/service.js';
import { SettingsService } from '../settings/service.js';
import { callProvider, type ProviderProfileLike, type RenderVars } from './adapter.js';
import type { HeaderRow, ResponseMap } from './types.js';

export interface ProfileInput {
  name: string;
  method?: string;
  url: string;
  headers?: HeaderRow[];
  bodyTemplate: string;
  responseMap: ResponseMap;
  style?: string;
  memoryMode?: string;
  instructions?: string;
  maxRounds?: number;
  maxSeconds?: number;
  maxOutputTokens?: number;
  maxToolCalls?: number;
  historyWindow?: number;
  priceInPerMillion?: number;
  priceOutPerMillion?: number;
}

const KNOWN_PLACEHOLDERS = new Set([
  'instructions',
  'input',
  'tools',
  'max_output_tokens',
  'previous_response_id',
  'session_id',
]);

export class ProviderService {
  private secrets: SecretsService;
  private settings: SettingsService;
  constructor(private readonly db: Database) {
    this.secrets = new SecretsService(db);
    this.settings = new SettingsService(db);
  }

  /** Validate placeholders: all must be known or secret.*. Returns secret names. */
  static validatePlaceholders(profile: {
    bodyTemplate: string;
    url: string;
    headers?: HeaderRow[];
  }): { secretNames: string[] } {
    const all = new Set<string>();
    for (const p of extractPlaceholders(profile.bodyTemplate)) all.add(p);
    for (const p of extractPlaceholders(profile.url)) all.add(p);
    for (const h of profile.headers ?? []) {
      for (const p of extractPlaceholders(h.value)) all.add(p);
    }
    const unknown: string[] = [];
    const secretNames: string[] = [];
    for (const name of all) {
      if (name.startsWith('secret.')) secretNames.push(name.slice(7));
      else if (!KNOWN_PLACEHOLDERS.has(name)) unknown.push(name);
    }
    if (unknown.length > 0) {
      throw badRequest(
        'unknown_placeholders',
        `Unknown placeholders: ${unknown.join(', ')}`,
        unknown,
      );
    }
    return { secretNames };
  }

  async list(workspaceId: string) {
    return this.db
      .select()
      .from(providerProfiles)
      .where(eq(providerProfiles.workspaceId, workspaceId));
  }

  async get(workspaceId: string, id: string) {
    const rows = await this.db
      .select()
      .from(providerProfiles)
      .where(and(eq(providerProfiles.workspaceId, workspaceId), eq(providerProfiles.id, id)))
      .limit(1);
    return rows[0] ?? null;
  }

  async getActive(workspaceId: string) {
    const rows = await this.db
      .select()
      .from(providerProfiles)
      .where(
        and(eq(providerProfiles.workspaceId, workspaceId), eq(providerProfiles.isActive, true)),
      )
      .limit(1);
    return rows[0] ?? null;
  }

  async create(workspaceId: string, input: ProfileInput, userId?: string) {
    ProviderService.validatePlaceholders(input);
    const row = await insertReturning(this.db, providerProfiles, {
      workspaceId,
      name: input.name,
      method: input.method ?? 'POST',
      url: input.url,
      headersJson: input.headers ?? [],
      bodyTemplate: input.bodyTemplate,
      responseMapJson: input.responseMap,
      style: input.style ?? input.responseMap.style ?? 'chat',
      memoryMode: input.memoryMode ?? 'stateless',
      instructions: input.instructions ?? '',
      maxRounds: input.maxRounds ?? 6,
      maxSeconds: input.maxSeconds ?? 45,
      maxOutputTokens: input.maxOutputTokens ?? 2000,
      maxToolCalls: input.maxToolCalls ?? 8,
      historyWindow: input.historyWindow ?? 12,
      priceInPerMillion: input.priceInPerMillion ?? 0,
      priceOutPerMillion: input.priceOutPerMillion ?? 0,
      updatedBy: userId,
    });
    await this.saveRevision(row.id, 1, input, userId);
    return row;
  }

  async update(workspaceId: string, id: string, input: ProfileInput, userId?: string) {
    const existing = await this.get(workspaceId, id);
    if (!existing) throw new AppError('not_found', 'Profile not found', { status: 404 });
    ProviderService.validatePlaceholders(input);
    const version = existing.version + 1;
    await this.db
      .update(providerProfiles)
      .set({
        name: input.name,
        method: input.method ?? 'POST',
        url: input.url,
        headersJson: input.headers ?? [],
        bodyTemplate: input.bodyTemplate,
        responseMapJson: input.responseMap,
        style: input.style ?? input.responseMap.style ?? 'chat',
        memoryMode: input.memoryMode ?? 'stateless',
        instructions: input.instructions ?? '',
        maxRounds: input.maxRounds ?? 6,
        maxSeconds: input.maxSeconds ?? 45,
        maxOutputTokens: input.maxOutputTokens ?? 2000,
        maxToolCalls: input.maxToolCalls ?? 8,
        historyWindow: input.historyWindow ?? 12,
        priceInPerMillion: input.priceInPerMillion ?? 0,
        priceOutPerMillion: input.priceOutPerMillion ?? 0,
        version,
        updatedBy: userId,
        updatedAt: new Date(),
        // Any edit invalidates the prior successful "Send once".
        lastSendOkAt: null,
      })
      .where(and(eq(providerProfiles.workspaceId, workspaceId), eq(providerProfiles.id, id)));
    const row = await selectById(this.db, providerProfiles, id);
    await this.saveRevision(id, version, input, userId);
    return row;
  }

  private async saveRevision(
    profileId: string,
    version: number,
    input: ProfileInput,
    userId?: string,
  ) {
    // Secrets are not stored in the payload (only references in headers/body).
    await this.db.insert(providerProfileRevisions).values({
      profileId,
      version,
      payloadJson: input as unknown as Record<string, unknown>,
      savedBy: userId,
    });
  }

  /** Activate a profile: requires a prior successful Send once (spec §7.7). */
  async activate(workspaceId: string, id: string) {
    const profile = await this.get(workspaceId, id);
    if (!profile) throw new AppError('not_found', 'Profile not found', { status: 404 });
    if (!profile.lastSendOkAt) {
      throw badRequest(
        'send_once_required',
        'Run "Send once" successfully before activating this profile',
      );
    }
    await this.db.transaction(async (tx) => {
      await tx
        .update(providerProfiles)
        .set({ isActive: false })
        .where(
          and(
            eq(providerProfiles.workspaceId, workspaceId),
            ne(providerProfiles.id, id),
            eq(providerProfiles.isActive, true),
          ),
        );
      await tx
        .update(providerProfiles)
        .set({ isActive: true })
        .where(and(eq(providerProfiles.workspaceId, workspaceId), eq(providerProfiles.id, id)));
    });
  }

  /** Build a runtime profile (resolving secret values) from a stored row. */
  async toRuntime(workspaceId: string, row: typeof providerProfiles.$inferSelect): Promise<{
    profile: ProviderProfileLike;
    secrets: Record<string, string>;
  }> {
    const headers = (row.headersJson as HeaderRow[]) ?? [];
    const { secretNames } = ProviderService.validatePlaceholders({
      bodyTemplate: row.bodyTemplate,
      url: row.url,
      headers,
    });
    const secrets = await this.secrets.resolveMany(workspaceId, secretNames);
    const settings = await this.settings.get(workspaceId);
    return {
      profile: {
        method: row.method,
        url: row.url,
        headers,
        bodyTemplate: row.bodyTemplate,
        responseMap: row.responseMapJson as ResponseMap,
        maxSeconds: row.maxSeconds,
        providerHostAllowlist: settings.provider_host_allowlist,
      },
      secrets,
    };
  }

  /** "Send once": one request with a sample message; marks lastSendOkAt on 2xx. */
  async sendOnce(workspaceId: string, id: string, sampleMessage: string) {
    const row = await this.get(workspaceId, id);
    if (!row) throw new AppError('not_found', 'Profile not found', { status: 404 });
    const { profile, secrets } = await this.toRuntime(workspaceId, row);

    const vars: RenderVars = buildSampleVars(row.style, row.instructions, sampleMessage, row.maxOutputTokens);
    const { response, trace } = await callProvider(profile, vars, secrets);

    const ok = response.http_status >= 200 && response.http_status < 300 && !response.error;
    if (ok) {
      await this.db
        .update(providerProfiles)
        .set({ lastSendOkAt: new Date() })
        .where(eq(providerProfiles.id, id));
    }
    return { ok, response, trace };
  }
}

/** Build {{input}}/{{instructions}} shaped for the style for a one-off send. */
function buildSampleVars(
  style: string,
  instructions: string,
  message: string,
  maxOutputTokens: number,
): RenderVars {
  const vars: RenderVars = {
    instructions,
    max_output_tokens: maxOutputTokens,
    tools: [],
    session_id: 'test-session',
  };
  if (style === 'responses') {
    vars.input = [{ role: 'user', content: [{ type: 'input_text', text: message }] }];
  } else {
    vars.input = [{ role: 'user', content: message }];
  }
  return vars;
}
