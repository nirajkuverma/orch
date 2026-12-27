import { describe, it, expect, beforeAll } from 'vitest';
import request from 'supertest';
import { getHarness, type Harness } from './harness.js';
import { users } from '../src/db/schema.js';
import { insertReturning } from '../src/db/returning.js';
import { hashPassword } from '../src/domain/auth/passwords.js';

let h: Harness;

/** Create a user and return its id. */
async function makeUser(email: string): Promise<string> {
  const u = await insertReturning(h.db, users, {
    email,
    name: email,
    passwordHash: await hashPassword('password12345'),
  });
  return u.id;
}

interface LoginResult {
  cookie: string;
  csrf: string;
}

async function login(email: string): Promise<LoginResult> {
  const res = await request(h.app)
    .post('/v1/admin/auth/login')
    .send({ email, password: 'password12345' });
  expect(res.status).toBe(200);
  const setCookie = res.headers['set-cookie'] as unknown as string[];
  return { cookie: setCookie[0]!.split(';')[0]!, csrf: res.body.csrfToken as string };
}

beforeAll(async () => {
  h = await getHarness();
});

describe('M0 — foundations', () => {
  it('health and readiness', async () => {
    expect((await request(h.app).get('/healthz')).body.ok).toBe(true);
    expect((await request(h.app).get('/readyz')).status).toBe(200);
  });

  it('ACCEPTANCE: a Viewer cannot change settings (403); an Owner can', async () => {
    const ownerId = await makeUser('owner-m0@example.com');
    const owner = await login('owner-m0@example.com');

    // Owner creates a workspace (becomes owner member).
    const wsRes = await request(h.app)
      .post('/v1/admin/workspaces')
      .set('Cookie', owner.cookie)
      .set('X-CSRF-Token', owner.csrf)
      .send({ name: 'Acme', slug: `acme-${Date.now()}` });
    expect(wsRes.status).toBe(201);
    const wsId = wsRes.body.workspace.id as string;

    // Add a viewer member.
    const viewerId = await makeUser('viewer-m0@example.com');
    await h.services.workspaces.addMember(wsId, viewerId, 'viewer');
    const viewer = await login('viewer-m0@example.com');

    // Viewer: read OK, write forbidden.
    const vRead = await request(h.app)
      .get('/v1/admin/settings')
      .set('Cookie', viewer.cookie)
      .set('X-Workspace-Id', wsId);
    expect(vRead.status).toBe(200);

    const vWrite = await request(h.app)
      .patch('/v1/admin/settings')
      .set('Cookie', viewer.cookie)
      .set('X-CSRF-Token', viewer.csrf)
      .set('X-Workspace-Id', wsId)
      .send({ greeting: 'hacked' });
    expect(vWrite.status).toBe(403);

    // Owner: write OK.
    const oWrite = await request(h.app)
      .patch('/v1/admin/settings')
      .set('Cookie', owner.cookie)
      .set('X-CSRF-Token', owner.csrf)
      .set('X-Workspace-Id', wsId)
      .send({ greeting: 'Welcome!' });
    expect(oWrite.status).toBe(200);
    expect(oWrite.body.settings.greeting).toBe('Welcome!');

    expect(ownerId).toBeTruthy();
  });

  it('ACCEPTANCE: a stored secret never appears in any API response', async () => {
    const uid = await makeUser('sec-owner@example.com');
    const owner = await login('sec-owner@example.com');
    const wsRes = await request(h.app)
      .post('/v1/admin/workspaces')
      .set('Cookie', owner.cookie)
      .set('X-CSRF-Token', owner.csrf)
      .send({ name: 'Sec', slug: `sec-${Date.now()}` });
    const wsId = wsRes.body.workspace.id as string;

    const SECRET = 'sk-this-must-never-leak-123';
    const put = await request(h.app)
      .put('/v1/admin/secrets/OPENAI_KEY')
      .set('Cookie', owner.cookie)
      .set('X-CSRF-Token', owner.csrf)
      .set('X-Workspace-Id', wsId)
      .send({ value: SECRET });
    expect(put.status).toBe(200);
    expect(JSON.stringify(put.body)).not.toContain(SECRET);

    // List returns names only.
    const list = await request(h.app)
      .get('/v1/admin/secrets')
      .set('Cookie', owner.cookie)
      .set('X-Workspace-Id', wsId);
    expect(list.body.names).toContain('OPENAI_KEY');
    expect(JSON.stringify(list.body)).not.toContain(SECRET);

    // Internal resolve returns the plaintext (used by provider adapter only).
    expect(await h.services.secrets.resolve(wsId, 'OPENAI_KEY')).toBe(SECRET);
    expect(uid).toBeTruthy();
  });

  it('ACCEPTANCE: unknown settings keys dropped, out-of-range ints clamped', async () => {
    const uid = await makeUser('norm-owner@example.com');
    const owner = await login('norm-owner@example.com');
    const wsRes = await request(h.app)
      .post('/v1/admin/workspaces')
      .set('Cookie', owner.cookie)
      .set('X-CSRF-Token', owner.csrf)
      .send({ name: 'Norm', slug: `norm-${Date.now()}` });
    const wsId = wsRes.body.workspace.id as string;

    const patch = await request(h.app)
      .patch('/v1/admin/settings')
      .set('Cookie', owner.cookie)
      .set('X-CSRF-Token', owner.csrf)
      .set('X-Workspace-Id', wsId)
      .send({ totally_unknown: 'x', max_message_length: 999999 });
    expect(patch.status).toBe(200);
    expect('totally_unknown' in patch.body.settings).toBe(false);
    expect(patch.body.settings.max_message_length).toBe(8000);
    expect(uid).toBeTruthy();
  });

  it('CSRF is enforced on mutations', async () => {
    const uid = await makeUser('csrf-owner@example.com');
    const owner = await login('csrf-owner@example.com');
    const res = await request(h.app)
      .post('/v1/admin/workspaces')
      .set('Cookie', owner.cookie)
      // no CSRF header
      .send({ name: 'NoCsrf', slug: `nocsrf-${Date.now()}` });
    expect(res.status).toBe(403);
    expect(uid).toBeTruthy();
  });

  it('login lockout after repeated failures', async () => {
    await makeUser('lock@example.com');
    for (let i = 0; i < 10; i++) {
      await request(h.app)
        .post('/v1/admin/auth/login')
        .send({ email: 'lock@example.com', password: 'wrong' });
    }
    const res = await request(h.app)
      .post('/v1/admin/auth/login')
      .send({ email: 'lock@example.com', password: 'password12345' });
    expect(res.status).toBe(429); // locked
  });
});
