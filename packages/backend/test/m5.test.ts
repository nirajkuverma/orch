import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { getHarness, getStorage, type Harness } from './harness.js';
import { users, providerProfiles, widgetKeys, leads, sessions, messages } from '../src/db/schema.js';
import { hashPassword } from '../src/domain/auth/passwords.js';
import { responsesPreset } from '../src/domain/provider/presets.js';
import { runTurn, type TurnDeps } from '../src/domain/orchestration/loop.js';
import { acquireSessionLock } from '../src/lib/locks.js';
import { getBuiltins } from '../src/domain/tools/builtins.js';

let h: Harness;
let wsId: string;
let userId: string;
let providerServer: Server;
let providerUrl: string;
const requestBodies: unknown[] = [];

/** A scripted "responses"-style provider: round 1 returns reasoning + a tool
 *  call, round 2 (once a tool output is present) returns the final answer. */
beforeAll(async () => {
  h = await getHarness();
  await getStorage();

  providerServer = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw || '{}') as { input?: unknown[] };
      requestBodies.push(body);
      const input = Array.isArray(body.input) ? body.input : [];
      const sawToolOutput = input.some(
        (i) => (i as { type?: string }).type === 'function_call_output',
      );
      const alwaysTool = (req.url ?? '').includes('always');
      res.setHeader('content-type', 'application/json');
      if (alwaysTool || !sawToolOutput) {
        res.end(
          JSON.stringify({
            id: 'resp_1',
            output: [
              { type: 'reasoning', id: 'rsn_1', summary: ['thinking about plans'] },
              {
                type: 'function_call',
                call_id: 'call_1',
                name: 'search_knowledge',
                arguments: '{"query":"business plan price"}',
              },
            ],
            usage: { input_tokens: 10, output_tokens: 6 },
          }),
        );
      } else {
        res.end(
          JSON.stringify({
            id: 'resp_2',
            output: [
              { type: 'message', content: [{ type: 'output_text', text: 'The Business plan is 99 USD per month.' }] },
            ],
            usage: { input_tokens: 20, output_tokens: 9 },
          }),
        );
      }
    });
  });
  await new Promise<void>((r) => providerServer.listen(0, '127.0.0.1', r));
  providerUrl = `http://127.0.0.1:${(providerServer.address() as { port: number }).port}/respond`;

  const [u] = await h.db
    .insert(users)
    .values({ email: 'm5@example.com', name: 'm5', passwordHash: await hashPassword('password12345') })
    .returning({ id: users.id });
  userId = u!.id;
  const ws = await h.services.workspaces.create({ name: 'Chat', slug: `chat-${Date.now()}`, ownerUserId: userId });
  wsId = ws.id;
  await h.services.settings.patch(wsId, { provider_host_allowlist: ['127.0.0.1'] });
});

afterAll(() => {
  providerServer.close();
});

async function activeProfile(maxRounds: number, alwaysTool = false): Promise<void> {
  // Remove any existing active profile for a clean slate.
  await h.db.delete(providerProfiles).where(eq(providerProfiles.workspaceId, wsId));
  const p = await h.services.provider.create(wsId, {
    name: 'mock',
    url: alwaysTool ? providerUrl.replace('/respond', '/always') : providerUrl,
    bodyTemplate: responsesPreset.bodyTemplate,
    responseMap: responsesPreset.responseMap,
    style: 'responses',
    instructions: 'You are a helpful assistant for Acme.',
    maxRounds,
  });
  await h.db
    .update(providerProfiles)
    .set({ isActive: true, lastSendOkAt: new Date() })
    .where(eq(providerProfiles.id, p.id));
}

function deps(): TurnDeps {
  return { db: h.db, provider: h.services.provider, settings: h.services.settings };
}

async function newSession(): Promise<string> {
  const created = await h.services.sessions.create(wsId, {});
  const row = await h.services.sessions.getByPublicId(wsId, created.publicId);
  return row!.id;
}

describe('M5 — orchestration loop & public API', () => {
  it('ACCEPTANCE: a tool-calling turn stores items in order and replays reasoning', async () => {
    await activeProfile(4);
    requestBodies.length = 0;
    const sessionId = await newSession();
    const out = await runTurn(deps(), { workspaceId: wsId, sessionId, text: 'How much is the Business plan?' });
    expect(out.ok).toBe(true);
    expect(out.reply).toContain('99 USD');

    const items = await h.db
      .select()
      .from(messages)
      .where(eq(messages.sessionId, sessionId))
      .orderBy(messages.seq);
    const order = items.map((i) => `${i.itemType}:${i.role ?? ''}`);
    expect(order).toEqual([
      'message:user',
      'reasoning:',
      'function_call:',
      'function_call_output:',
      'message:assistant',
    ]);

    // Round 2 request must replay the reasoning item from round 1.
    expect(requestBodies.length).toBe(2);
    const round2 = requestBodies[1] as { input: { type?: string }[] };
    expect(round2.input.some((i) => i.type === 'reasoning')).toBe(true);
  });

  it('ACCEPTANCE: max_rounds exhausted → fallback with code max_rounds and flagged session', async () => {
    await activeProfile(2, true); // every round returns a tool call → never finishes
    const sessionId = await newSession();
    const out = await runTurn(deps(), { workspaceId: wsId, sessionId, text: 'loop forever please' });
    expect(out.ok).toBe(false);
    expect(out.code).toBe('max_rounds');
    const s = await h.db.select().from(sessions).where(eq(sessions.id, sessionId));
    expect(s[0]!.status).toBe('flagged');
  });

  it('ACCEPTANCE: a second concurrent message for the same session → session_busy', async () => {
    await activeProfile(4);
    const sessionId = await newSession();
    // Hold the lock as if a first turn were in flight.
    const token = await acquireSessionLock(sessionId, 10_000);
    expect(token).toBeTruthy();
    await expect(
      runTurn(deps(), { workspaceId: wsId, sessionId, text: 'concurrent' }),
    ).rejects.toMatchObject({ name: 'SessionBusyError' });
  });

  it('ACCEPTANCE: create_lead without observed consent stores nothing', async () => {
    const createLead = getBuiltins().create_lead!;
    const sessionId = await newSession();
    const before = await h.db.select().from(leads).where(eq(leads.workspaceId, wsId));
    const out = (await createLead(
      { name: 'Pat', email: 'pat@example.com', consent: true },
      { workspaceId: wsId, sessionId, turnNo: 1, flags: {} }, // no server-observed consent
    )) as { error?: string };
    expect(out.error).toBe('consent_not_observed');
    const after = await h.db.select().from(leads).where(eq(leads.workspaceId, wsId));
    expect(after.length).toBe(before.length);
  });

  it('create_lead with observed consent stores a lead using server-detected details', async () => {
    const createLead = getBuiltins().create_lead!;
    const sessionId = await newSession();
    const out = (await createLead(
      { name: 'Jordan', email: 'typo@wrong.com', consent: true },
      {
        workspaceId: wsId,
        sessionId,
        turnNo: 2,
        flags: { consent: true, email: 'jordan@example.com', contact_shared: true },
      },
    )) as { ok?: boolean; lead_id?: string; detail_not_from_visitor?: boolean };
    expect(out.ok).toBe(true);
    const row = await h.db.select().from(leads).where(eq(leads.id, out.lead_id!));
    expect(row[0]!.email).toBe('jordan@example.com'); // server-detected preferred
    expect(out.detail_not_from_visitor).toBe(true);
  });

  it('ACCEPTANCE: origin not in the allowlist → 403', async () => {
    const [key] = await h.db
      .insert(widgetKeys)
      .values({
        workspaceId: wsId,
        publicKey: `pk_${Date.now()}`,
        allowedOriginsJson: ['https://good.example'],
      })
      .returning();
    const res = await request(h.app)
      .get('/v1/widget/config')
      .set('x-orc-key', key!.publicKey)
      .set('Origin', 'https://evil.example');
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('origin_not_allowed');

    const ok = await request(h.app)
      .get('/v1/widget/config')
      .set('x-orc-key', key!.publicKey)
      .set('Origin', 'https://good.example');
    expect(ok.status).toBe(200);
    expect(ok.headers['access-control-allow-origin']).toBe('https://good.example');
  });

  it('ACCEPTANCE: a workspace key cannot read another workspace’s session', async () => {
    // Workspace B with its own session.
    const wsB = await h.services.workspaces.create({ name: 'B', slug: `b-${Date.now()}`, ownerUserId: userId });
    const bSession = await h.services.sessions.create(wsB.id, {});

    // Workspace A key tries to read B's session by its public id.
    const [keyA] = await h.db
      .insert(widgetKeys)
      .values({
        workspaceId: wsId,
        publicKey: `pka_${Date.now()}`,
        allowedOriginsJson: ['https://a.example'],
      })
      .returning();
    const res = await request(h.app)
      .get(`/v1/widget/sessions/${bSession.publicId}/messages`)
      .set('x-orc-key', keyA!.publicKey)
      .set('Origin', 'https://a.example')
      .set('x-orc-visitor-token', bSession.token);
    expect(res.status).toBe(401);
    expect(res.body.error).toBe('invalid_session');
  });
});
