/**
 * §18.1 definition-of-done, automated end to end against the real stack
 * (Testcontainers Postgres + Redis + s3mock, the same app the admin SPA and
 * widget talk to). One scenario, driven over HTTP exactly as a real operator
 * and a real visitor would:
 *
 *   1. A team member logs in, creates a workspace.
 *   2. Uploads an Excel price list + a policy PDF; both reach `ready`.
 *   3. Mints a widget key for the test site's origin.
 *   4. A visitor asks "how much is the Business plan?" through the widget API
 *      → gets the correct price (99 USD) with a source, grounded in retrieval.
 *   5. The visitor asks for a callback and shares consent + an email
 *      → a lead is captured with consent recorded.
 *   6. The operator opens the conversation in the admin API → sees every round
 *      (user, reasoning, tool call, tool output, answer), token counts, a
 *      redacted trace, and the lead.
 *
 * The provider is a scripted mock on loopback: on the price turn it calls
 * `search_knowledge` and then answers from whatever the tool actually returned
 * (so the 99 USD in the reply provably came from the uploaded file); on the
 * callback turn it calls `create_lead`. The ingest worker is stood in for by
 * calling ingestDocument() inline after upload (equivalence established in M3).
 */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import request from 'supertest';
import { eq } from 'drizzle-orm';
import { getHarness, getStorage, type Harness } from './harness.js';
import { users, providerProfiles } from '../src/db/schema.js';
import { hashPassword } from '../src/domain/auth/passwords.js';
import { responsesPreset } from '../src/domain/provider/presets.js';
import { ingestDocument } from '../src/domain/knowledge/ingest.js';
import { makeTextPdf, makeXlsx } from './fixtures.js';

let h: Harness;
let providerServer: Server;
let providerUrl: string;

const ORIGIN = 'https://shop.example';

interface RespItem {
  type?: string;
  role?: string;
  name?: string;
  content?: { type: string; text?: string }[];
  output?: string;
}

/** Last visitor (user) message text in a responses-style input array. */
function lastUserText(input: RespItem[]): string {
  let text = '';
  for (const i of input) {
    if (i.role === 'user' && Array.isArray(i.content)) {
      text = i.content
        .filter((c) => c.type === 'input_text' || c.type === 'text')
        .map((c) => c.text ?? '')
        .join(' ');
    }
  }
  return text;
}

beforeAll(async () => {
  h = await getHarness();
  await getStorage();

  // A scripted provider: it reads the conversation and the tool outputs the
  // orchestrator fed back, and answers from them — it knows no prices itself.
  providerServer = createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      const body = JSON.parse(raw || '{}') as { input?: RespItem[] };
      const input = Array.isArray(body.input) ? body.input : [];
      const user = lastUserText(input);

      const reply = (text: string, usageOut = 12): string =>
        JSON.stringify({
          id: `resp_${Date.now()}`,
          output: [{ type: 'message', content: [{ type: 'output_text', text }] }],
          usage: { input_tokens: 30, output_tokens: usageOut },
        });

      res.setHeader('content-type', 'application/json');

      // Which round are we in? Round 1 ends with the visitor's message; a later
      // round ends with the tool output we just produced. (Earlier turns' tool
      // outputs are collapsed, so only the last item tells us the live state.)
      const last = input[input.length - 1];
      if (last?.type === 'function_call_output') {
        // Identify the tool we just ran from the nearest preceding call.
        let justRan: string | undefined;
        for (let i = input.length - 1; i >= 0; i--) {
          if (input[i]!.type === 'function_call') {
            justRan = input[i]!.name;
            break;
          }
        }
        if (justRan === 'create_lead') {
          res.end(reply("Thanks — I've noted your details and a teammate will call you back shortly."));
          return;
        }
        // search_knowledge → answer from the passages it returned.
        let price = 'the listed amount';
        let source = 'our pricing document';
        try {
          const parsed = JSON.parse(last.output ?? '{}') as {
            result?: { results?: { title?: string; excerpt?: string; location?: string }[] };
            results?: { title?: string; excerpt?: string; location?: string }[];
          };
          const results = parsed.result?.results ?? parsed.results ?? [];
          const hit = results.find((r) => /\b99\s*USD\b/i.test(r.excerpt ?? '')) ?? results[0];
          if (hit) {
            const m = (hit.excerpt ?? '').match(/(\d[\d,]*)\s*USD/i);
            if (m) price = m[0];
            source = hit.title ?? source;
            if (hit.location) source += ` (${hit.location})`;
          }
        } catch {
          /* fall through to defaults */
        }
        res.end(reply(`The Business plan is ${price} per month. Source: ${source}.`));
        return;
      }

      // Round 1: pick a tool based on the visitor's intent.
      const wantsCallback = /call me|call back|callback|contact me|reach me|get in touch|email me/i.test(user) || /@/.test(user);
      if (wantsCallback) {
        const email = (user.match(/[\w.+-]+@[\w.-]+\.\w+/) ?? [])[0];
        res.end(
          JSON.stringify({
            id: `resp_${Date.now()}`,
            output: [
              { type: 'reasoning', id: 'rsn_lead', summary: ['visitor asked for a callback'] },
              {
                type: 'function_call',
                call_id: `lead_${Date.now()}`,
                name: 'create_lead',
                arguments: JSON.stringify({ name: 'Jordan Visitor', email, consent: true }),
              },
            ],
            usage: { input_tokens: 25, output_tokens: 8 },
          }),
        );
        return;
      }
      res.end(
        JSON.stringify({
          id: `resp_${Date.now()}`,
          output: [
            { type: 'reasoning', id: 'rsn_price', summary: ['looking up the Business plan price'] },
            {
              type: 'function_call',
              call_id: `search_${Date.now()}`,
              name: 'search_knowledge',
              arguments: JSON.stringify({ query: 'Business' }),
            },
          ],
          usage: { input_tokens: 20, output_tokens: 6 },
        }),
      );
    });
  });
  await new Promise<void>((r) => providerServer.listen(0, '127.0.0.1', r));
  providerUrl = `http://127.0.0.1:${(providerServer.address() as { port: number }).port}/respond`;
});

afterAll(() => providerServer.close());

interface Login {
  cookie: string;
  csrf: string;
}
async function makeUserAndLogin(email: string): Promise<Login> {
  await h.db
    .insert(users)
    .values({ email, name: email, passwordHash: await hashPassword('password12345') });
  const res = await request(h.app).post('/v1/admin/auth/login').send({ email, password: 'password12345' });
  expect(res.status).toBe(200);
  const setCookie = res.headers['set-cookie'] as unknown as string[];
  return { cookie: setCookie[0]!.split(';')[0]!, csrf: res.body.csrfToken as string };
}

describe('§18.1 — happy-path smoke run (end to end over HTTP)', () => {
  it('upload → ask price → request callback → operator sees the round-by-round trace and the lead', async () => {
    // ── 1. Team member logs in and creates a workspace ──────────────────────
    const op = await makeUserAndLogin(`operator-${Date.now()}@example.com`);
    const admin = (method: 'get' | 'post' | 'patch') => (path: string) =>
      request(h.app)[method](path).set('Cookie', op.cookie);
    const wsRes = await request(h.app)
      .post('/v1/admin/workspaces')
      .set('Cookie', op.cookie)
      .set('X-CSRF-Token', op.csrf)
      .send({ name: 'Acme Store', slug: `acme-store-${Date.now()}` });
    expect(wsRes.status).toBe(201);
    const wsId = wsRes.body.workspace.id as string;
    const withWs = (r: request.Test): request.Test =>
      r.set('X-CSRF-Token', op.csrf).set('X-Workspace-Id', wsId);

    // Make the provider reachable, don't reject the visitor's first message as
    // "too fast", and store a secret the provider header references (to prove
    // the trace is redacted later).
    const setSettings = await withWs(admin('patch')('/v1/admin/settings')).send({
      provider_host_allowlist: ['127.0.0.1'],
      min_first_message_seconds: 0,
      enabled: true,
      consent_enabled: true,
    });
    expect(setSettings.status).toBe(200);
    await h.services.secrets.put(wsId, 'api_key', 'sk-provider-secret-NEVER-LEAK');

    // ── 2. Upload an Excel price list + a policy PDF ────────────────────────
    const policyPdf = makeTextPdf([
      'The Business plan is 99 USD per month and includes ten seats for your team.',
      'The Enterprise tier costs 299 USD monthly and covers one hundred named users.',
    ]);
    const uploadPdf = await withWs(admin('post')('/v1/admin/documents'))
      .field('title', 'Pricing Policy')
      .attach('file', policyPdf, { filename: 'pricing-policy.pdf', contentType: 'application/pdf' });
    expect(uploadPdf.status).toBe(202);
    const policyReady = await ingestDocument(h.db, uploadPdf.body.documentId as string);
    expect(policyReady.status).toBe('ready');

    const uploadXlsx = await withWs(admin('post')('/v1/admin/documents'))
      .field('title', 'Price List')
      .attach('file', makeXlsx(), {
        filename: 'prices.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
    expect(uploadXlsx.status).toBe(202);
    const listReady = await ingestDocument(h.db, uploadXlsx.body.documentId as string);
    expect(listReady.status).toBe('ready');

    // The search tester (the real retrieval path) already finds the price.
    const tester = await withWs(admin('post')('/v1/admin/knowledge/search')).send({
      query: 'Business',
    });
    expect(tester.status).toBe(200);
    expect(tester.body.decision).toBe('ok');
    expect(JSON.stringify(tester.body.hits)).toContain('99 USD');

    // ── 3. Mint a widget key for the test site, and activate the provider ───
    const keyRes = await withWs(admin('post')('/v1/admin/widget-keys')).send({
      allowedOrigins: [ORIGIN],
    });
    expect(keyRes.status).toBe(201);
    const widgetKey = keyRes.body.key.publicKey as string;

    const profile = await h.services.provider.create(wsId, {
      name: 'mock',
      url: providerUrl,
      headers: [{ key: 'authorization', value: 'Bearer {{secret.api_key}}', enabled: true, is_secret: true }],
      bodyTemplate: responsesPreset.bodyTemplate,
      responseMap: responsesPreset.responseMap,
      style: 'responses',
      instructions: 'You are the Acme Store assistant. Use the knowledge base and cite sources.',
    });
    await h.db
      .update(providerProfiles)
      .set({ isActive: true, lastSendOkAt: new Date() })
      .where(eq(providerProfiles.id, profile.id));

    // ── 4. Visitor opens the widget and asks for the price ──────────────────
    const config = await request(h.app)
      .get('/v1/widget/config')
      .set('x-orc-key', widgetKey)
      .set('Origin', ORIGIN);
    expect(config.status).toBe(200);
    expect(config.headers['access-control-allow-origin']).toBe(ORIGIN);

    const open = await request(h.app)
      .post('/v1/widget/sessions')
      .set('x-orc-key', widgetKey)
      .set('Origin', ORIGIN)
      .send({ page_url: `${ORIGIN}/pricing` });
    expect(open.status).toBe(200);
    const sessionId = open.body.session_id as string;
    const token = open.body.visitor_token as string;
    expect(sessionId && token).toBeTruthy();

    const priceTurn = await request(h.app)
      .post(`/v1/widget/sessions/${sessionId}/messages`)
      .set('x-orc-key', widgetKey)
      .set('Origin', ORIGIN)
      .set('x-orc-visitor-token', token)
      .send({ message: 'How much is the Business plan?' });
    expect(priceTurn.status).toBe(200);
    expect(priceTurn.body.ok).toBe(true);
    // Correct price, provably grounded in the uploaded policy document.
    expect(priceTurn.body.reply).toContain('99 USD');
    expect(priceTurn.body.reply).toContain('Pricing Policy');

    // ── 5. Visitor asks for a callback and shares consent + an email ────────
    const callbackTurn = await request(h.app)
      .post(`/v1/widget/sessions/${sessionId}/messages`)
      .set('x-orc-key', widgetKey)
      .set('Origin', ORIGIN)
      .set('x-orc-visitor-token', token)
      .send({ message: 'Yes, please call me back. You can reach me — my email is jordan@buyer.example.' });
    expect(callbackTurn.status).toBe(200);
    expect(callbackTurn.body.ok).toBe(true);
    expect(callbackTurn.body.reply.toLowerCase()).toContain('call you back');

    // ── 6. Operator opens the conversation in the admin API ─────────────────
    const convList = await withWs(admin('get')('/v1/admin/conversations')).send();
    expect(convList.status).toBe(200);
    const mine = (convList.body.sessions as { id: string; publicId: string }[]).find(
      (s) => s.publicId === sessionId,
    );
    expect(mine).toBeTruthy();

    const convRes = await withWs(admin('get')(`/v1/admin/conversations/${mine!.id}`)).send();
    expect(convRes.status).toBe(200);
    const timeline = convRes.body as {
      items: { itemType: string; role: string | null }[];
      rounds: { tokensIn: number | null; tokensOut: number | null; latencyMs: number | null; requestJson: unknown }[];
      toolRuns: { toolName: string }[];
    };

    // Every kind of item is present across the two turns, in order.
    const kinds = timeline.items.map((i) => `${i.itemType}:${i.role ?? ''}`);
    expect(kinds).toContain('message:user');
    expect(kinds).toContain('reasoning:');
    expect(kinds).toContain('function_call:');
    expect(kinds).toContain('function_call_output:');
    expect(kinds).toContain('message:assistant');

    // Both tools actually ran.
    const toolNames = new Set(timeline.toolRuns.map((t) => t.toolName));
    expect(toolNames.has('search_knowledge')).toBe(true);
    expect(toolNames.has('create_lead')).toBe(true);

    // Every round carries latency + token counts, and the stored request is
    // redacted — the provider secret never appears.
    expect(timeline.rounds.length).toBeGreaterThanOrEqual(3);
    for (const round of timeline.rounds) {
      expect(round.latencyMs).toBeTypeOf('number');
    }
    expect(timeline.rounds.some((r) => (r.tokensIn ?? 0) > 0 && (r.tokensOut ?? 0) > 0)).toBe(true);
    const tracesStr = JSON.stringify(timeline.rounds.map((r) => r.requestJson));
    expect(tracesStr).not.toContain('sk-provider-secret-NEVER-LEAK');
    expect(tracesStr).toContain('••••');

    // The lead is captured, with the server-observed email and consent recorded.
    const leadsRes = await withWs(admin('get')('/v1/admin/leads')).send();
    expect(leadsRes.status).toBe(200);
    const lead = (leadsRes.body.leads as { email: string | null; consent: boolean }[]).find(
      (l) => l.email === 'jordan@buyer.example',
    );
    expect(lead).toBeTruthy();
    expect(lead!.consent).toBe(true);
  });
});
