# AI Chat Orchestrator

A platform-agnostic AI chat orchestrator: a backend service (public chat API,
admin API, in-process job runner), an admin SPA, and an embeddable chat widget.
Built from the spec in `AI Chat Orchestrator Platform-Agnostic Build Spec.pdf`.

**Stack:** Node + Express (TypeScript) · MySQL 8 (`FULLTEXT` keyword retrieval,
administered with phpMyAdmin) · local-disk file storage · a MySQL-backed job
queue drained by cron (no Redis, no separate worker) · React + Vite admin ·
vanilla-TS Shadow-DOM widget. This profile targets single-process hosting such
as cPanel "Setup Node.js App". See [`docs/DEPLOY-CPANEL.md`](docs/DEPLOY-CPANEL.md).

## Monorepo layout

| Package | Purpose |
| --- | --- |
| `packages/shared` | Shared types, template renderer, safe JSON-path, constants |
| `packages/backend` | Express API + job runner + parser (Drizzle + mysql2) |
| `packages/admin` | React + Vite admin SPA (added in M7) |
| `packages/widget` | Embeddable chat widget (added in M6) |

## Local development

```bash
corepack enable                 # provides pnpm
pnpm install
cp .env.example .env            # fill MASTER_ENCRYPTION_KEY, AUTH_SECRET, JOB_DRAIN_TOKEN
docker compose up -d            # MySQL (3306) + phpMyAdmin (http://localhost:8080)
pnpm --filter @orch/shared build
pnpm migrate                    # run DB migrations + FULLTEXT index
pnpm seed                       # create a demo owner + workspace
pnpm dev:api                    # http://localhost:4000
pnpm --filter @orch/backend jobs:drain   # process queued jobs (run on a timer/cron)
```

MySQL listens on `3306`; phpMyAdmin is at `http://localhost:8080` (server `mysql`,
user `orch` / `orch`).

### Generate keys for `.env`

```bash
openssl rand -base64 32   # MASTER_ENCRYPTION_KEY
openssl rand -base64 48   # AUTH_SECRET
openssl rand -base64 24   # JOB_DRAIN_TOKEN
```

## Testing

```bash
pnpm test            # all packages
```

Backend integration tests use **Testcontainers** (an ephemeral MySQL 8),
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
      local-disk storage, parsers (PDF/DOCX/XLSX/MD/TXT), clean/chunk/index
      pipeline, atomic chunk swap on replace, queued ingest job.
- [x] **M4** Retrieval (keyword-only) — query prep, MySQL `MATCH … AGAINST`
      (boolean mode) candidate search (published/ready only), RRF-ready fusion
      with relative floor + neighbour merge + per-doc cap, `search_knowledge` /
      `get_document_section` built-ins, search tester.
- [x] **M5** Orchestration loop & public chat API — bounded turn loop
      (per-session DB row lock, context builder, budgets, reasoning replay,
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
      reports), widget-key management (8-digit public keys), data-retention +
      outbound event webhooks, and a React + Vite + TanStack Query admin SPA.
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
