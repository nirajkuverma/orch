# AI Chat Orchestrator

A platform-agnostic AI chat orchestrator: a backend service (public chat API,
admin API, ingestion worker), an admin SPA, and an embeddable chat widget.
Built from the spec in `AI Chat Orchestrator Platform-Agnostic Build Spec.pdf`.

**Stack:** Node + Express (TypeScript) · PostgreSQL (`tsvector` full-text,
keyword-only retrieval) · Redis + BullMQ · S3-compatible storage (MinIO) ·
React + Vite admin · vanilla-TS Shadow-DOM widget.

## Monorepo layout

| Package | Purpose |
| --- | --- |
| `packages/shared` | Shared types, template renderer, safe JSON-path, constants |
| `packages/backend` | Express API + worker + parser (Drizzle, BullMQ) |
| `packages/admin` | React + Vite admin SPA (added in M7) |
| `packages/widget` | Embeddable chat widget (added in M6) |

## Local development

```bash
corepack enable                 # provides pnpm
pnpm install
cp .env.example .env            # fill MASTER_ENCRYPTION_KEY and AUTH_SECRET
docker compose up -d postgres redis   # (minio added for M3)
pnpm --filter @orch/shared build
pnpm migrate                    # run DB migrations + RLS
pnpm seed                       # create a demo owner + workspace
pnpm dev:api                    # http://localhost:4000
```

Dev service ports are remapped to avoid clashes: Postgres `5433`, Redis `6381`.

### Generate a key pair for `.env`

```bash
openssl rand -base64 32   # MASTER_ENCRYPTION_KEY
openssl rand -base64 48   # AUTH_SECRET
```

## Testing

```bash
pnpm test            # all packages
```

Backend integration tests use **Testcontainers** (ephemeral Postgres + Redis),
so they need a running Docker daemon but do not touch your dev containers.

## Build milestones

See the build plan. Status:

- [x] **M0** Foundations — repo, DB schema/migrations, auth + roles, settings,
      secrets (envelope encryption), audit log.
- [x] **M1** Provider adapter — generic HTTP provider, template renderer,
      safe JSON-path response map, SSRF guard, 3 presets.
- [x] **M2** Tools — registry + revisions, strict Ajv validator, runner,
      gating, signed webhook tools, auto-disable.
- [x] **M3** Knowledge ingestion — uploads (magic-byte + SHA-256 dedup),
      S3 storage, parsers (PDF/DOCX/XLSX/MD/TXT), clean/chunk/index pipeline,
      atomic chunk swap on replace, BullMQ ingest worker.
- [x] **M4** Retrieval (keyword-only) — query prep, `websearch_to_tsquery`
      candidate search (published/ready only), RRF-ready fusion with relative
      floor + neighbour merge + per-doc cap, `search_knowledge` /
      `get_document_section` built-ins, search tester.
- [x] **M5** Orchestration loop & public chat API — bounded turn loop
      (per-session Redis lock, context builder, budgets, reasoning replay,
      tool loop), guardrails (output filter, server-side consent detection),
      lead capture (`create_lead`), public `/v1/widget` API (config, sessions
      with hashed visitor tokens, messages, forget-me), origin/CORS allowlist,
      honeypot + rate limits.
- [x] **M6** Widget + platform wrappers — embeddable Shadow-DOM widget
      (safe Markdown→DOM renderer, no innerHTML, ~6 KB gz), `OrcChat` global
      API, React/Vue/Angular wrappers, WordPress companion plugin, demo page.
      (Browser e2e: axe/keyboard via Playwright, deferred to CI/manual.)
- [x] **M7** Admin observability & SPA — observability API (conversation
      list + full timeline with redacted traces, leads, summary/unanswered
      reports), widget-key management, data-retention job + outbound event
      webhooks, and a React + Vite + TanStack Query admin SPA (9 screens).
- [x] **M8** Token saving & hardening — rolling conversation summaries
      (Utility AI, ≤120 words, out-of-window turns only, queued/coalesced per
      session, never inlined and never deletes), stateless-window context
      builder that collapses old tool outputs and replays reasoning for the
      current turn only (keeps a 30-turn chat at the same context size as a
      6-turn one), and a k6 load-test script (`packages/backend/loadtest/`)
      encoding the §17.1 targets. SSE streaming, query-rewrite and rerank
      remain documented P2 (off by default).

### Definition of done (§18.1)

The whole happy path — a team member uploads a price list + policy, a visitor
asks for the Business plan price and gets it with a source, then asks for a
callback and the lead appears in admin with the full round-by-round trace — is
verified end to end over HTTP against the real stack by
[`packages/backend/test/smoke.test.ts`](packages/backend/test/smoke.test.ts).
Run it with `pnpm --filter @orch/backend smoke`, or drive it by hand in the
browser following [`docs/SMOKE.md`](docs/SMOKE.md).
