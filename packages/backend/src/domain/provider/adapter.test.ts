import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type Server } from 'node:http';
import { resetEnvCache } from '../../config/env.js';
import { callProvider, type ProviderProfileLike } from './adapter.js';
import { chatPreset } from './presets.js';

let server: Server;
let port: number;
let lastRequest: { headers: Record<string, string | string[] | undefined>; body: unknown };

beforeAll(async () => {
  process.env.DATABASE_URL = 'postgres://x:x@localhost:5432/x';
  process.env.MASTER_ENCRYPTION_KEY = Buffer.alloc(32, 2).toString('base64');
  process.env.AUTH_SECRET = Buffer.alloc(48, 2).toString('base64');
  resetEnvCache();

  server = createServer((req, res) => {
    let data = '';
    req.on('data', (c) => (data += c));
    req.on('end', () => {
      lastRequest = { headers: req.headers, body: JSON.parse(data || '{}') };
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          id: 'chatcmpl-x',
          choices: [{ message: { content: 'ok' } }],
          usage: { prompt_tokens: 3, completion_tokens: 1 },
        }),
      );
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  port = (server.address() as { port: number }).port;
});

afterAll(() => {
  server.close();
});

function profile(): ProviderProfileLike {
  return {
    method: 'POST',
    url: `http://127.0.0.1:${port}/v1/chat`,
    headers: [
      { key: 'authorization', value: 'Bearer {{secret.API_KEY}}', enabled: true, is_secret: true },
    ],
    bodyTemplate: chatPreset.bodyTemplate,
    responseMap: chatPreset.responseMap,
    maxSeconds: 10,
    providerHostAllowlist: ['127.0.0.1'],
  };
}

describe('provider adapter', () => {
  it('sends, resolves a secret header, and parses the response', async () => {
    const { response } = await callProvider(
      profile(),
      { instructions: 'be nice', input: [{ role: 'user', content: 'hi' }], tools: [], max_output_tokens: 100 },
      { API_KEY: 'sk-live-xyz' },
    );
    expect(response.text).toBe('ok');
    expect(lastRequest.headers.authorization).toBe('Bearer sk-live-xyz');
  });

  it('ACCEPTANCE: visitor text cannot inject JSON fields into the request body', async () => {
    const malicious = '", "model": "attacker-model", "x": "';
    await callProvider(
      profile(),
      { instructions: 'sys', input: [{ role: 'user', content: malicious }], tools: [], max_output_tokens: 50 },
      { API_KEY: 'sk-1' },
    );
    const body = lastRequest.body as Record<string, unknown>;
    expect(body.model).toBe('MODEL_NAME'); // not overwritten
    const messages = body.messages as { content: string }[];
    expect(messages[0]!.content).toBe(malicious); // preserved as a single string
  });

  it('ACCEPTANCE: secrets are replaced with •••• in the stored trace', async () => {
    const { trace } = await callProvider(
      profile(),
      { instructions: 's', input: [{ role: 'user', content: 'hi' }], tools: [], max_output_tokens: 50 },
      { API_KEY: 'sk-super-secret-abc' },
    );
    const serialized = JSON.stringify(trace);
    expect(serialized).not.toContain('sk-super-secret-abc');
    expect(trace.headers.authorization).toBe('Bearer ••••');
  });
});
