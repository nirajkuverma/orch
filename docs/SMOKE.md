# Happy-path smoke run (spec §18.1)

This is the product's definition of done: a new team member creates a
workspace, uploads an Excel price list + a policy PDF, drops the widget snippet
on a test site, a visitor asks "how much is the Business plan?" and gets the
correct price with a source, then asks for a callback — and the lead shows up in
admin with every round, tool call and token count visible.

There are two ways to run it.

## 1. Automated (canonical — runs in CI)

```sh
pnpm --filter @orch/backend smoke        # or: pnpm --filter @orch/backend test
```

[`packages/backend/test/smoke.test.ts`](../packages/backend/test/smoke.test.ts)
drives the entire scenario over HTTP against a real MySQL (Testcontainers) with
local-disk storage, the same app the admin SPA and widget talk to. The AI provider
is a scripted mock on loopback that answers **only** from what retrieval actually
returned, so the "99 USD" in the reply provably comes from the uploaded file.
It asserts: both documents reach `ready`; the search tester finds the price; the
widget returns the grounded answer with a source; a lead is captured with
server-observed consent; and the admin conversation API shows the full
round-by-round timeline with a **redacted** trace (the provider secret never
appears) and token counts.

No Docker daemon? The test harness needs one (it starts containers). On a box
without Docker, use the manual run below against a `docker compose` stack.

## 2. Manual (drive the real SPA + widget in a browser)

```sh
cp .env.example .env                      # fill MASTER_ENCRYPTION_KEY, AUTH_SECRET,
                                          #   JOB_DRAIN_TOKEN (see README for openssl lines)
docker compose up -d                      # MySQL (3306) + phpMyAdmin (:8080)
pnpm --filter @orch/backend migrate       # forward-only schema + FULLTEXT index
pnpm --filter @orch/backend seed          # demo owner + workspace
pnpm --filter @orch/backend dev:api       # public + admin API on :4000
pnpm --filter @orch/admin dev             # admin SPA on :5173 (proxies /v1 → :4000)
```

There is **no separate worker process**. Background jobs (ingest, summary,
retention) are drained on demand — run this whenever you upload a document, or
put it on a timer/cron the way cPanel does:

```sh
pnpm --filter @orch/backend jobs:drain            # process due jobs once and exit
pnpm --filter @orch/backend jobs:drain maintenance  # also run daily retention/purge
```

(The same work is exposed over HTTP at `POST /internal/jobs/drain`, guarded by
`JOB_DRAIN_TOKEN`, for a cron that pings the running API.)

The scripts load the repo-root `.env` automatically (`--env-file-if-exists`); on
cPanel, where the real environment is set by the panel, no `.env` file is needed.

Seed prints the login: **owner@example.com / password12345**. Then, in the admin
SPA:

1. **Provider** → create a profile (pick the Responses/Chat/Messages preset for
   your model), paste the API key as a secret, **Send once** to prove it works,
   then **Activate**.
2. **Knowledge** → upload an Excel price list and a policy PDF, then run
   `jobs:drain` (above) so ingestion processes them; wait for both to go
   `ready`. Use the **Search tester** to confirm "Business" finds the price.
3. **Install** → create a widget key, add your test site's origin, copy the
   snippet. For a quick check, open
   [`packages/widget/example/index.html`](../packages/widget/example/index.html)
   and point it at your key.
4. In the widget: ask "How much is the Business plan?" → you should get the
   price and a source. Then "Yes, please call me back, my email is you@you.com"
   → a consent card / confirmation.
5. Back in admin: **Conversations** → open the chat → every round, tool card,
   reasoning and token count is there, with **Show trace** redacting secrets.
   **Leads** → your callback request is listed with consent recorded.

That is the §18.1 scenario, which the automated test encodes end to end.
