/**
 * k6 load test for the public chat API — encodes the spec §17.1 targets.
 *
 * This is a deliverable, not part of CI: it needs a running API with a seeded
 * workspace + widget key and a provider profile pointed at a fast mock (so the
 * numbers measure *our* overhead, not the upstream model). Run it against a
 * staging instance, never a laptop, or the thresholds are meaningless.
 *
 *   k6 run \
 *     -e BASE=https://staging.example.com \
 *     -e WIDGET_KEY=wk_live_xxx \
 *     -e ORIGIN=https://test-site.example.com \
 *     packages/backend/loadtest/chat.js
 *
 * §17.1 targets asserted below:
 *   - server overhead p95 ≤ 150 ms   (time minus the mocked provider latency;
 *     here we require the whole round-trip p95 ≤ 150 ms against a ~0 ms mock)
 *   - 200 concurrent conversations per instance sustained without errors
 *   (search p95 ≤ 300 ms @ 50k chunks is covered by a separate retrieval bench)
 */
import http from 'k6/http';
import { check, fail } from 'k6';

const BASE = __ENV.BASE || 'http://localhost:4000';
const WIDGET_KEY = __ENV.WIDGET_KEY;
const ORIGIN = __ENV.ORIGIN || BASE;

if (!WIDGET_KEY) {
  throw new Error('set WIDGET_KEY (a live widget key for a seeded workspace)');
}

export const options = {
  scenarios: {
    conversations: {
      executor: 'constant-vus',
      vus: 200, // 200 concurrent conversations / instance (§17.1)
      duration: '1m',
    },
  },
  thresholds: {
    // Whole round-trip p95 ≤ 150 ms against a ~0 ms mock provider = server overhead.
    'http_req_duration{name:message}': ['p(95)<150'],
    http_req_failed: ['rate<0.01'],
    checks: ['rate>0.99'],
  },
};

const headers = () => ({
  'Content-Type': 'application/json',
  'X-Orc-Widget-Key': WIDGET_KEY,
  Origin: ORIGIN,
});

export default function () {
  // One VU = one conversation: open a session once, then send a message.
  const sessionRes = http.post(`${BASE}/v1/widget/sessions`, '{}', {
    headers: headers(),
    tags: { name: 'session' },
  });
  if (!check(sessionRes, { 'session 200': (r) => r.status === 200 })) {
    fail(`session create failed: ${sessionRes.status} ${sessionRes.body}`);
  }
  const body = sessionRes.json();
  const sessionId = body.session_id ?? body.id;
  const token = body.token;

  const msgRes = http.post(
    `${BASE}/v1/widget/sessions/${sessionId}/messages`,
    JSON.stringify({ text: 'How much is the Business plan?' }),
    { headers: { ...headers(), 'X-Orc-Session-Token': token }, tags: { name: 'message' } },
  );
  check(msgRes, {
    'message 200': (r) => r.status === 200,
    'message ok': (r) => {
      try {
        return r.json().ok !== false || typeof r.json().text === 'string';
      } catch {
        return false;
      }
    },
  });
}
