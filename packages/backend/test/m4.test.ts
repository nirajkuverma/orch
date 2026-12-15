import { describe, it, expect, beforeAll } from 'vitest';
import { getHarness, getStorage, type Harness } from './harness.js';
import { users } from '../src/db/schema.js';
import { hashPassword } from '../src/domain/auth/passwords.js';
import { KnowledgeService } from '../src/domain/knowledge/service.js';
import { ingestDocument } from '../src/domain/knowledge/ingest.js';
import { retrieve, type RetrievalSettings } from '../src/domain/knowledge/retrieve.js';
import { getBuiltins } from '../src/domain/tools/builtins.js';
import { sessions } from '../src/db/schema.js';
import type { ToolContext } from '../src/domain/tools/types.js';

let h: Harness;
let wsId: string;
let knowledge: KnowledgeService;
let sessionId: string;

const SETTINGS: RetrievalSettings = { searchLimit: 5, excerptChars: 600, minRelativeScore: 0.35 };

const DOCS: Record<string, string> = {
  Pricing: `# Pricing and Plans

We offer three plans. The Starter plan is free forever and includes one seat.
The Business plan costs ninety nine dollars per month and includes ten seats.
The Enterprise plan costs two hundred ninety nine dollars per month for one hundred seats.

## Billing

Billing is monthly by default. Annual billing gives a twenty percent discount.
Every invoice is sent by email and can be paid by card or bank transfer.
Each additional seat beyond the included allowance is charged separately.`,

  Refunds: `# Refunds and Cancellation

You can request a refund within thirty days of purchase. This is our money back guarantee.
To cancel your subscription, open billing settings and click cancel. Cancellation takes
effect at the end of the current period. Partial refunds are prorated for annual plans.`,

  Shipping: `# Shipping and Delivery

Standard delivery takes three to five business days. We ship internationally to most
countries. Every order includes a tracking number so you can track your order online.
International shipments may be subject to customs duties handled by the local courier.
Orders leave our warehouse within one business day.`,

  Security: `# Security and Compliance

All customer data is encrypted at rest using AES-256 and in transit using TLS.
We are GDPR compliant and support data export and deletion requests. We retain
personal data only as long as necessary. We hold a SOC2 Type II report and keep
detailed audit logs of administrative actions for compliance reviews.`,

  Support: `# Support

Our support hours are Monday to Friday, nine to five. You can contact support by
email, by phone, or through live chat inside the app. Typical response time is under
one business day. Urgent issues are escalated to a senior engineer immediately.`,

  Integrations: `# Integrations

We provide a REST API with OAuth authentication and signed webhooks for events.
You can connect with Slack to receive notifications, or use Zapier to automate
workflows. Every REST endpoint is documented with examples and rate limits.`,
};

const GOLDEN: [string, string][] = [
  ['How much does the Business plan cost?', 'Pricing'],
  ['What is the price of the Enterprise plan?', 'Pricing'],
  ['Is there a free Starter plan?', 'Pricing'],
  ['Do you offer an annual billing discount?', 'Pricing'],
  ['How many seats are included in each plan?', 'Pricing'],
  ['Can I get a refund?', 'Refunds'],
  ['What is your money back guarantee?', 'Refunds'],
  ['How do I cancel my subscription?', 'Refunds'],
  ['How long does delivery take?', 'Shipping'],
  ['Do you ship internationally?', 'Shipping'],
  ['How can I track my order?', 'Shipping'],
  ['Do you handle customs duties?', 'Shipping'],
  ['Is my data encrypted?', 'Security'],
  ['Are you GDPR compliant?', 'Security'],
  ['How long do you retain personal data?', 'Security'],
  ['Do you have a SOC2 report?', 'Security'],
  ['What are your support hours?', 'Support'],
  ['How do I contact support by phone?', 'Support'],
  ['Do you have a REST API with webhooks?', 'Integrations'],
  ['Can I connect with Slack or Zapier?', 'Integrations'],
];

beforeAll(async () => {
  h = await getHarness();
  await getStorage();
  const [u] = await h.db
    .insert(users)
    .values({
      email: 'm4@example.com',
      name: 'm4',
      passwordHash: await hashPassword('password12345'),
    })
    .returning({ id: users.id });
  const ws = await h.services.workspaces.create({
    name: 'Retrieval',
    slug: `retrieval-${Date.now()}`,
    ownerUserId: u!.id,
  });
  wsId = ws.id;
  knowledge = new KnowledgeService(h.db, async () => {});

  for (const [title, body] of Object.entries(DOCS)) {
    const up = await knowledge.upload(wsId, {
      filename: `${title}.md`,
      mimeType: 'text/markdown',
      buffer: Buffer.from(body, 'utf8'),
      title,
    });
    await ingestDocument(h.db, up.documentId);
  }

  const [s] = await h.db
    .insert(sessions)
    .values({
      workspaceId: wsId,
      publicId: `m4-${Date.now()}`,
      tokenHash: 'a'.repeat(64),
      status: 'active',
    })
    .returning({ id: sessions.id });
  sessionId = s!.id;
});

describe('M4 — keyword retrieval', () => {
  it('ACCEPTANCE: hit-rate@5 ≥ 90% on the golden set', async () => {
    let hits = 0;
    const misses: string[] = [];
    for (const [question, expected] of GOLDEN) {
      const r = await retrieve(h.db, { workspaceId: wsId, query: question, settings: SETTINGS });
      const titles = r.hits.map((hh) => hh.documentTitle);
      if (titles.includes(expected)) hits++;
      else misses.push(`${question} -> got [${titles.join(', ')}], expected ${expected}`);
    }
    const rate = hits / GOLDEN.length;
    if (rate < 0.9) console.error('MISSES:\n' + misses.join('\n'));
    expect(rate).toBeGreaterThanOrEqual(0.9);
  });

  it('ACCEPTANCE: an unpublished document never appears in results', async () => {
    const up = await knowledge.upload(wsId, {
      filename: 'secret.md',
      mimeType: 'text/markdown',
      buffer: Buffer.from(
        '# Secret\n\nThe magicword xyzzyplugh unlocks the hidden vault only.\n',
        'utf8',
      ),
      title: 'Secret',
      isPublished: false,
    });
    await ingestDocument(h.db, up.documentId);
    const doc = await knowledge.get(wsId, up.documentId);
    expect(doc?.status).toBe('ready');
    expect(doc?.isPublished).toBe(false);

    const r = await retrieve(h.db, { workspaceId: wsId, query: 'xyzzyplugh magicword', settings: SETTINGS });
    expect(r.decision).toBe('none');
    expect(r.hits).toHaveLength(0);
  });

  it('rejects a query that is too short after cleaning', async () => {
    const r = await retrieve(h.db, { workspaceId: wsId, query: 'a to', settings: SETTINGS });
    expect(r.error).toBe('query_too_short');
    expect(r.decision).toBe('none');
  });

  function ctx(): ToolContext {
    return { workspaceId: wsId, sessionId, turnNo: 1, flags: {} };
  }

  it('ACCEPTANCE: get_document_section refuses a chunk id the session has not seen', async () => {
    const getSection = getBuiltins().get_document_section!;
    const out = (await getSection({ chunk_id: 'never-seen-id' }, ctx())) as {
      error?: string;
    };
    expect(out.error).toBe('chunk_not_available');
  });

  it('search_knowledge records seen chunks and get_document_section then reads one', async () => {
    const search = getBuiltins().search_knowledge!;
    const result = (await search({ query: 'How much is the Business plan?' }, ctx())) as {
      decision: string;
      results: { chunk_id: string }[];
    };
    expect(result.decision).toBe('ok');
    expect(result.results.length).toBeGreaterThan(0);

    const chunkId = result.results[0]!.chunk_id;
    const getSection = getBuiltins().get_document_section!;
    const section = (await getSection({ chunk_id: chunkId }, ctx())) as {
      text?: string;
      error?: string;
    };
    expect(section.error).toBeUndefined();
    expect(section.text).toContain('Business');
  });
});
