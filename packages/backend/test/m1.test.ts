import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import { createServer, type Server } from 'node:http';
import { getHarness, type Harness } from './harness.js';
import { users } from '../src/db/schema.js';
import { insertReturning } from '../src/db/returning.js';
import { hashPassword } from '../src/domain/auth/passwords.js';
import { chatPreset } from '../src/domain/provider/presets.js';

let h: Harness;
let server: Server;
let port: number;

async function makeOwner(email: string): Promise<string> {
  const u = await insertReturning(h.db, users, {
    email,
    name: email,
    passwordHash: await hashPassword('password12345'),
  });
  return u.id;
}

async function login(email: string): Promise<{ cookie: string; csrf: string }> {
  const res = await request(h.app)
    .post('/v1/admin/auth/login')
    .send({ email, password: 'password12345' });
  const setCookie = res.headers['set-cookie'] as unknown as string[];
  return { cookie: setCookie[0]!.split(';')[0]!, csrf: res.body.csrfToken as string };
}

beforeAll(async () => {
  h = await getHarness();
  server = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      void data;
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          id: 'c1',
          choices: [{ message: { content: 'hello from fake provider' } }],
          usage: { prompt_tokens: 2, completion_tokens: 2 },
        }),
      );
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  port = (server.address() as { port: number }).port;
});

afterAll(() => server.close());

describe('M1 — provider adapter (service + HTTP)', () => {
  it('create → activate blocked until Send once → send → activate', async () => {
    await makeOwner('m1-owner@example.com');
    const owner = await login('m1-owner@example.com');
    const hdr = (extra: Record<string, string> = {}) => ({
      Cookie: owner.cookie,
      'X-CSRF-Token': owner.csrf,
      ...extra,
    });

    const wsRes = await request(h.app)
      .post('/v1/admin/workspaces')
      .set(hdr())
      .send({ name: 'P', slug: `prov-${Date.now()}` });
    const wsId = wsRes.body.workspace.id as string;

    // Allow the loopback fake provider for this workspace.
    await request(h.app)
      .patch('/v1/admin/settings')
      .set(hdr({ 'X-Workspace-Id': wsId }))
      .send({ provider_host_allowlist: ['127.0.0.1'] });

    // Create a profile pointing at the fake provider.
    const create = await request(h.app)
      .post('/v1/admin/profiles')
      .set(hdr({ 'X-Workspace-Id': wsId }))
      .send({
        name: 'OpenAI-compatible',
        url: `http://127.0.0.1:${port}/v1/chat`,
        headers: [{ key: 'authorization', value: 'Bearer {{secret.KEY}}', enabled: true }],
        bodyTemplate: chatPreset.bodyTemplate,
        responseMap: chatPreset.responseMap,
      });
    expect(create.status).toBe(201);
    const profileId = create.body.profile.id as string;

    // Store the secret the header references.
    await request(h.app)
      .put('/v1/admin/secrets/KEY')
      .set(hdr({ 'X-Workspace-Id': wsId }))
      .send({ value: 'sk-test' });

    // Activation blocked before a successful Send once.
    const act1 = await request(h.app)
      .post(`/v1/admin/profiles/${profileId}/activate`)
      .set(hdr({ 'X-Workspace-Id': wsId }));
    expect(act1.status).toBe(400);
    expect(act1.body.error).toBe('send_once_required');

    // Send once succeeds against the fake provider.
    const send = await request(h.app)
      .post(`/v1/admin/profiles/${profileId}/send`)
      .set(hdr({ 'X-Workspace-Id': wsId }))
      .send({ message: 'hi' });
    expect(send.status).toBe(200);
    expect(send.body.result.ok).toBe(true);
    expect(send.body.result.response.text).toBe('hello from fake provider');
    // Trace must not leak the secret.
    expect(JSON.stringify(send.body.result.trace)).not.toContain('sk-test');

    // Now activation works.
    const act2 = await request(h.app)
      .post(`/v1/admin/profiles/${profileId}/activate`)
      .set(hdr({ 'X-Workspace-Id': wsId }));
    expect(act2.status).toBe(200);

    const active = await h.services.provider.getActive(wsId);
    expect(active?.id).toBe(profileId);
  });

  it('rejects a profile with unknown placeholders', async () => {
    await makeOwner('m1-owner2@example.com');
    const owner = await login('m1-owner2@example.com');
    const wsRes = await request(h.app)
      .post('/v1/admin/workspaces')
      .set({ Cookie: owner.cookie, 'X-CSRF-Token': owner.csrf })
      .send({ name: 'P2', slug: `prov2-${Date.now()}` });
    const wsId = wsRes.body.workspace.id as string;

    const create = await request(h.app)
      .post('/v1/admin/profiles')
      .set({ Cookie: owner.cookie, 'X-CSRF-Token': owner.csrf, 'X-Workspace-Id': wsId })
      .send({
        name: 'bad',
        url: 'https://api.example.com/v1',
        bodyTemplate: '{"x": {{nonsense}}}',
        responseMap: { style: 'chat' },
      });
    expect(create.status).toBe(400);
    expect(create.body.error).toBe('unknown_placeholders');
  });
});
