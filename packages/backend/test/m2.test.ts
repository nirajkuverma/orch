import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import { getHarness, type Harness } from './harness.js';
import { users, sessions } from '../src/db/schema.js';
import { hashPassword } from '../src/domain/auth/passwords.js';
import { ToolRunner } from '../src/domain/tools/runner.js';
import { getBuiltins } from '../src/domain/tools/builtins.js';
import type { ToolContext } from '../src/domain/tools/types.js';

let h: Harness;
let server: Server;
let port: number;
let wsId: string;
let sessionId: string;

beforeAll(async () => {
  h = await getHarness();

  const [u] = await h.db
    .insert(users)
    .values({
      email: 'm2@example.com',
      name: 'm2',
      passwordHash: await hashPassword('password12345'),
    })
    .returning({ id: users.id });
  const ws = await h.services.workspaces.create({
    name: 'Tools',
    slug: `tools-${Date.now()}`,
    ownerUserId: u!.id,
  });
  wsId = ws.id;
  await h.services.settings.patch(wsId, { provider_host_allowlist: ['127.0.0.1'] });

  const [s] = await h.db
    .insert(sessions)
    .values({
      workspaceId: wsId,
      publicId: `pub-${Date.now()}`,
      tokenHash: 'a'.repeat(64),
      status: 'active',
    })
    .returning({ id: sessions.id });
  sessionId = s!.id;

  server = createServer((req, res) => {
    if (req.url === '/slow') {
      setTimeout(() => {
        res.setHeader('content-type', 'application/json');
        res.end('{"ok":true}');
      }, 500);
      return;
    }
    if (req.url === '/fail') {
      res.statusCode = 500;
      res.end('nope');
      return;
    }
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ status: 'shipped' }));
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as { port: number }).port;
});

afterAll(() => server.close());

function ctx(): ToolContext {
  return { workspaceId: wsId, sessionId, turnNo: 1, flags: {}, allowHosts: ['127.0.0.1'] };
}

const schema = { type: 'object', properties: { x: { type: 'string' } }, additionalProperties: false };

describe('M2 — tools runner', () => {
  it('unknown/disabled tool returns available names', async () => {
    const runner = new ToolRunner(h.db);
    const out = await runner.run({
      workspaceId: wsId,
      call: { call_id: '1', name: 'does_not_exist', arguments: '{}' },
      offeredToolNames: ['order_status'],
      ctx: ctx(),
      builtins: getBuiltins(),
      persist: false,
    });
    expect(out.envelope).toMatchObject({ ok: false, error: 'unknown_or_disabled_tool' });
  });

  it('invalid JSON arguments → arguments_not_valid_json', async () => {
    const tool = await h.services.tools.create(wsId, {
      name: 'echo_tool',
      kind: 'webhook',
      webhookUrl: `http://127.0.0.1:${port}/ok`,
      parametersSchema: schema,
    });
    const runner = new ToolRunner(h.db);
    const out = await runner.run({
      workspaceId: wsId,
      call: { call_id: '1', name: 'echo_tool', arguments: '{not json' },
      offeredToolNames: ['echo_tool'],
      ctx: ctx(),
      builtins: getBuiltins(),
    });
    expect(out.envelope).toMatchObject({ ok: false, error: 'arguments_not_valid_json' });
    void tool;
  });

  it('ACCEPTANCE: webhook timeout → tool_timeout and the loop can continue', async () => {
    await h.services.tools.create(wsId, {
      name: 'slow_tool',
      kind: 'webhook',
      webhookUrl: `http://127.0.0.1:${port}/slow`,
      timeoutMs: 100,
      parametersSchema: schema,
    });
    const runner = new ToolRunner(h.db);
    const out = await runner.run({
      workspaceId: wsId,
      call: { call_id: '1', name: 'slow_tool', arguments: '{}' },
      offeredToolNames: ['slow_tool'],
      ctx: ctx(),
      builtins: getBuiltins(),
    });
    expect(out.envelope).toMatchObject({ ok: false, error: 'tool_timeout' });
  });

  it('ACCEPTANCE: 3 consecutive failures auto-disable the tool', async () => {
    const created = await h.services.tools.create(wsId, {
      name: 'fail_tool',
      kind: 'webhook',
      webhookUrl: `http://127.0.0.1:${port}/fail`,
      timeoutMs: 2000,
      parametersSchema: schema,
    });
    const runner = new ToolRunner(h.db);
    for (let i = 0; i < 3; i++) {
      await runner.run({
        workspaceId: wsId,
        call: { call_id: String(i), name: 'fail_tool', arguments: '{}' },
        offeredToolNames: ['fail_tool'],
        ctx: ctx(),
        builtins: getBuiltins(),
      });
    }
    const after = await h.services.tools.get(wsId, created.id);
    expect(after?.isEnabled).toBe(false);
    expect(after?.consecutiveFailures).toBeGreaterThanOrEqual(3);
  });

  it('a successful webhook returns the result envelope', async () => {
    await h.services.tools.create(wsId, {
      name: 'order_status',
      kind: 'webhook',
      webhookUrl: `http://127.0.0.1:${port}/ok`,
      timeoutMs: 2000,
      parametersSchema: schema,
    });
    const runner = new ToolRunner(h.db);
    const out = await runner.run({
      workspaceId: wsId,
      call: { call_id: '1', name: 'order_status', arguments: '{"x":"1"}' },
      offeredToolNames: ['order_status'],
      ctx: ctx(),
      builtins: getBuiltins(),
    });
    expect(out.envelope).toEqual({ ok: true, result: { status: 'shipped' } });
  });
});
