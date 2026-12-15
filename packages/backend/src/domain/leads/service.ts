import { and, eq, or, gt, sql } from 'drizzle-orm';
import type { Database } from '../../db/client.js';
import { leads } from '../../db/schema.js';
import { SettingsService } from '../settings/service.js';
import { SecretsService } from '../secrets/service.js';
import { registerBuiltin } from '../tools/builtins.js';
import { callWebhook } from '../tools/webhook.js';
import { logger } from '../../lib/logging.js';
import type { ToolContext } from '../tools/types.js';

export interface LeadInput {
  name?: string;
  email?: string;
  phone?: string;
  note?: string;
  consentTextVersion?: string;
  sourcePage?: string;
}

export class LeadsService {
  constructor(private readonly db: Database) {}

  async list(workspaceId: string) {
    return this.db
      .select()
      .from(leads)
      .where(eq(leads.workspaceId, workspaceId))
      .orderBy(sql`${leads.createdAt} desc`);
  }

  /** Insert a lead, de-duplicating on the same email/phone in the last 24h. */
  async create(
    workspaceId: string,
    sessionId: string | null,
    input: LeadInput,
  ): Promise<{ id: string; duplicate: boolean }> {
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const dupConds = [];
    if (input.email) dupConds.push(eq(leads.email, input.email));
    if (input.phone) dupConds.push(eq(leads.phone, input.phone));
    if (dupConds.length > 0) {
      const existing = await this.db
        .select({ id: leads.id })
        .from(leads)
        .where(and(eq(leads.workspaceId, workspaceId), gt(leads.createdAt, since), or(...dupConds)))
        .limit(1);
      if (existing[0]) return { id: existing[0].id, duplicate: true };
    }

    const [row] = await this.db
      .insert(leads)
      .values({
        workspaceId,
        sessionId: sessionId ?? undefined,
        name: input.name,
        email: input.email,
        phone: input.phone,
        note: input.note,
        consent: true,
        consentTextVersion: input.consentTextVersion,
        sourcePage: input.sourcePage,
      })
      .returning({ id: leads.id });
    return { id: row!.id, duplicate: false };
  }
}

/**
 * Register the create_lead built-in (spec §11). Requires both argument consent
 * and server-observed consent; prefers server-detected contact details; never
 * emails the visitor. Returns a recoverable result on refusal (not a fault).
 */
export function registerLeadBuiltin(db: Database): void {
  const settings = new SettingsService(db);
  const secrets = new SecretsService(db);
  const service = new LeadsService(db);

  registerBuiltin('create_lead', async (args: Record<string, unknown>, ctx: ToolContext) => {
    const argConsent = args.consent === true;
    const serverConsent = ctx.flags.consent === true;
    if (!argConsent || !serverConsent) {
      return {
        error: 'consent_not_observed',
        hint: 'Only save a lead after the visitor has clearly agreed to be contacted in their own words.',
      };
    }

    // Prefer server-detected contact details over model-supplied ones (§11).
    const serverEmail = typeof ctx.flags.email === 'string' ? ctx.flags.email : undefined;
    const serverPhone = typeof ctx.flags.phone === 'string' ? ctx.flags.phone : undefined;
    const argEmail = typeof args.email === 'string' ? args.email : undefined;
    const argPhone = typeof args.phone === 'string' ? args.phone : undefined;
    const email = serverEmail ?? argEmail;
    const phone = serverPhone ?? argPhone;
    const detailNotFromVisitor =
      (argEmail && serverEmail && argEmail.toLowerCase() !== serverEmail.toLowerCase()) ||
      (argPhone && serverPhone && argPhone !== serverPhone);

    const name = typeof args.name === 'string' ? args.name.trim() : '';
    if (!name || (!email && !phone)) {
      return {
        error: 'insufficient_details',
        hint: 'A lead needs a name and at least an email or phone number shared by the visitor.',
      };
    }

    const s = await settings.get(ctx.workspaceId);
    const result = await service.create(ctx.workspaceId, ctx.sessionId, {
      name,
      email,
      phone,
      note: typeof args.note === 'string' ? args.note.slice(0, 1000) : undefined,
      consentTextVersion: s.consent_text_version,
      sourcePage: ctx.pageUrl,
    });

    // Best-effort notification; never blocks or fails the tool (§11, §15.4).
    if (!result.duplicate) {
      void notifyLead(secrets, ctx.workspaceId, s, {
        leadId: result.id,
        name,
        email,
        phone,
        sourcePage: ctx.pageUrl,
      }).catch((e) => logger.warn({ err: (e as Error).message }, 'lead notify failed'));
    }

    return {
      ok: true,
      lead_id: result.id,
      duplicate: result.duplicate,
      detail_not_from_visitor: Boolean(detailNotFromVisitor),
    };
  });
}

interface NotifyPayload {
  leadId: string;
  name: string;
  email?: string;
  phone?: string;
  sourcePage?: string;
}

async function notifyLead(
  secrets: SecretsService,
  workspaceId: string,
  s: { lead_notify_emails: string[]; lead_webhook_url: string; provider_host_allowlist: string[] },
  payload: NotifyPayload,
): Promise<void> {
  if (s.lead_notify_emails.length > 0) {
    // Email delivery is a deployment concern; log the intent for now.
    logger.info({ to: s.lead_notify_emails, leadId: payload.leadId }, 'lead email notification');
  }
  if (s.lead_webhook_url) {
    const secret = (await secrets.resolve(workspaceId, 'lead_webhook_secret')) ?? '';
    await callWebhook({
      url: s.lead_webhook_url,
      secret,
      payload: { event: 'lead.created', data: payload },
      timeoutMs: 10000,
      allowHosts: s.provider_host_allowlist,
    });
  }
}
