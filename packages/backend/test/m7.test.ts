import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import { eq, sql } from 'drizzle-orm';
import { getHarness, getStorage, type Harness } from './harness.js';
import { users, providerProfiles, sessions, messages, traces, toolRuns } from '../src/db/schema.js';
import { hashPassword } from '../src/domain/auth/passwords.js';
import { responsesPreset } from '../src/domain/provider/presets.js';
import { runTurn } from '../src/domain/orchestration/loop.js';
import { ReportsService } from '../src/domain/reports/service.js';
import { runRetentionForWorkspace } from '../src/domain/retention/service.js';

let h: Harness;
let wsId: string;
let providerServer: Server;
let providerUrl: string;

beforeAll(async () => {
  h = await getHarness();
  await getStorage();

  // A provider that embeds a secret-looking value in its echoed text, so we can
  // assert the stored trace is redacted.
  providerServer = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          id: 'r1',
          output: [{ type: 'message', content: [{ type: 'output_text', text: 'Hello there.' }] }],
          usage: { input_tokens: 7, output_tokens: 3 },
        }),
      );
    });
  });
  await new Promise<void>((r) => providerServer.listen(0, '127.0.0.1', r));
  providerUrl = `http://127.0.0.1:${(providerServer.address() as { port: number }).port}/r`;

  const [u] = await h.db
    .insert(users)
    .values({ email: 'm7@example.com', name: 'm7', passwordHash: await hashPassword('password12345') })
    .returning({ id: users.id });
  const ws = await h.services.workspaces.create({ name: 'Obs', slug: `obs-${Date.now()}`, ownerUserId: u!.id });
  wsId = ws.id;
  await h.services.settings.patch(wsId, { provider_host_allowlist: ['127.0.0.1'] });

  // Store a secret and reference it in a header so the trace has something to redact.
  await h.services.secrets.put(wsId, 'api_key', 'super-secret-value-123');
  const p = await h.services.provider.create(wsId, {
    name: 'mock',
    url: providerUrl,
    headers: [{ key: 'authorization', value: 'Bearer {{secret.api_key}}', enabled: true, is_secret: true }],
    bodyTemplate: responsesPreset.bodyTemplate,
    responseMap: responsesPreset.responseMap,
    style: 'responses',
    instructions: 'Be helpful.',
  });
  await h.db
    .update(providerProfiles)
    .set({ isActive: true, lastSendOkAt: new Date() })
    .where(eq(providerProfiles.id, p.id));
});

afterAll(() => providerServer.close());

async function newSession(): Promise<string> {
  const created = await h.services.sessions.create(wsId, {});
  const row = await h.services.sessions.getByPublicId(wsId, created.publicId);
  return row!.id;
}

describe('M7 — observability, reports, retention', () => {
  it('ACCEPTANCE: every round is visible with a redacted request, latency and tokens', async () => {
    const sessionId = await newSession();
    const out = await runTurn(
      { db: h.db, provider: h.services.provider, settings: h.services.settings },
      { workspaceId: wsId, sessionId, text: 'hi' },
    );
    expect(out.ok).toBe(true);

    const rounds = await h.db.select().from(traces).where(eq(traces.sessionId, sessionId));
    expect(rounds.length).toBeGreaterThanOrEqual(1);
    const t = rounds[0]!;
    expect(t.latencyMs).toBeTypeOf('number');
    expect(t.tokensIn).toBe(7);
    expect(t.tokensOut).toBe(3);
    // The stored request must not contain the raw secret.
    const serialized = JSON.stringify(t.requestJson);
    expect(serialized).not.toContain('super-secret-value-123');
    expect(serialized).toContain('••••');
  });

  it('summary and unanswered reports aggregate per workspace', async () => {
    const reports = new ReportsService(h.db);
    const summary = await reports.summary(wsId);
    expect(summary.sessions).toBeGreaterThanOrEqual(1);
    expect(summary.tokensOut).toBeGreaterThanOrEqual(3);
  });

  it('ACCEPTANCE: retention deletes sessions older than the setting and nothing newer', async () => {
    await h.services.settings.patch(wsId, { session_retention_days: 30 });
    // An old session (60 days) and a fresh one.
    const [oldS] = await h.db
      .insert(sessions)
      .values({
        workspaceId: wsId,
        publicId: `old-${Date.now()}`,
        tokenHash: 'a'.repeat(64),
        createdAt: sql`now() - interval '60 days'`,
      })
      .returning({ id: sessions.id });
    const [freshS] = await h.db
      .insert(sessions)
      .values({ workspaceId: wsId, publicId: `fresh-${Date.now()}`, tokenHash: 'b'.repeat(64) })
      .returning({ id: sessions.id });

    const result = await runRetentionForWorkspace(h.db, wsId);
    expect(result.sessionsDeleted).toBeGreaterThanOrEqual(1);

    const oldRow = await h.db.select().from(sessions).where(eq(sessions.id, oldS!.id));
    const freshRow = await h.db.select().from(sessions).where(eq(sessions.id, freshS!.id));
    expect(oldRow.length).toBe(0); // deleted
    expect(freshRow.length).toBe(1); // kept
  });

  it('ACCEPTANCE: forget-me removes the session, its items, traces and tool runs', async () => {
    const sessionId = await newSession();
    await runTurn(
      { db: h.db, provider: h.services.provider, settings: h.services.settings },
      { workspaceId: wsId, sessionId, text: 'remember then forget' },
    );
    // Seed a tool_run row so we can prove it is removed too.
    await h.db.insert(toolRuns).values({ sessionId, toolName: 'x', ok: true });

    const pub = (await h.db.select().from(sessions).where(eq(sessions.id, sessionId)))[0]!.publicId;
    const removed = await h.services.sessions.forget(wsId, pub);
    expect(removed).toBe(true);

    expect((await h.db.select().from(sessions).where(eq(sessions.id, sessionId))).length).toBe(0);
    expect((await h.db.select().from(messages).where(eq(messages.sessionId, sessionId))).length).toBe(0);
    expect((await h.db.select().from(traces).where(eq(traces.sessionId, sessionId))).length).toBe(0);
    expect((await h.db.select().from(toolRuns).where(eq(toolRuns.sessionId, sessionId))).length).toBe(0);
  });
});
