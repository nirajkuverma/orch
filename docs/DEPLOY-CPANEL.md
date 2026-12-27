# Deploying on cPanel (Node.js + MySQL)

This app is built to run on ordinary cPanel hosting: one Node process, a MySQL
database (administered with phpMyAdmin), the local filesystem for uploads, and
**cron** instead of a background worker. There is no Redis and no separate
worker process.

## What you need from the host

- **Setup Node.js App** (Passenger) — to run the Express server.
- **MySQL Databases** + **phpMyAdmin** — the database.
- **Cron Jobs** — to drain the background-job queue.
- A directory **outside** `public_html` for uploads and the `.env` file.

## 1. Create the database

In cPanel → **MySQL Databases**: create a database and a user, and add the user
to the database with **all privileges**. Note the full names (cPanel prefixes
them with your account, e.g. `acct_orch` / `acct_orchuser`). You will browse and
back this up from **phpMyAdmin**.

## 2. Upload the code and install

Upload the repo (or a built tarball) to a folder outside `public_html`, e.g.
`/home/<acct>/orch`. From the cPanel terminal (or the Node app's "Run NPM
Install"):

```sh
corepack enable
pnpm install --prod=false
pnpm --filter @orch/shared build
pnpm --filter @orch/backend build     # compiles to packages/backend/dist
pnpm --filter @orch/admin build        # static admin SPA (serve or upload)
pnpm --filter @orch/widget build       # widget bundle for your CDN/site
```

## 3. Configure `.env`

Copy `.env.example` to `.env` in `packages/backend` (or set these as environment
variables in the Node.js App UI). Key values:

```
DATABASE_URL=mysql://acct_orchuser:PASSWORD@localhost:3306/acct_orch
STORAGE_DIR=/home/<acct>/orch-data/uploads
JOB_DRAIN_TOKEN=<openssl rand -base64 24>
MASTER_ENCRYPTION_KEY=<openssl rand -base64 32>
AUTH_SECRET=<openssl rand -base64 48>
PUBLIC_API_BASE_URL=https://your-domain
NODE_ENV=production
```

`STORAGE_DIR` must be writable and **outside** `public_html` so uploads are not
web-accessible.

## 4. Migrate the database

```sh
pnpm --filter @orch/backend migrate    # creates tables + the FULLTEXT index
pnpm --filter @orch/backend seed        # optional: a demo owner + workspace
```

You can confirm the tables in phpMyAdmin afterwards.

## 5. Start the Node app

In **Setup Node.js App**: set the application root to the repo, the startup file
to `packages/backend/dist/entrypoints/api.js`, Node mode to **Production**, then
**Restart**. Check `https://your-domain/healthz` returns `{"ok":true}`.

## 6. Schedule the background jobs (cron)

There is no long-running worker, so cron drives the queue. Two options:

**A. Ping the internal endpoints** (works from any host):

```sh
# every minute: process queued ingest/summary jobs
* * * * * curl -s -X POST https://your-domain/internal/jobs/drain -H "x-job-token: $JOB_DRAIN_TOKEN" >/dev/null
# daily 03:30: retention + expired-session purge
30 3 * * * curl -s -X POST https://your-domain/internal/jobs/maintenance -H "x-job-token: $JOB_DRAIN_TOKEN" >/dev/null
```

**B. Run the Node CLI directly** (no HTTP round-trip):

```sh
* * * * * cd /home/<acct>/orch && node packages/backend/dist/entrypoints/drain.js >/dev/null 2>&1
30 3 * * * cd /home/<acct>/orch && node packages/backend/dist/entrypoints/drain.js maintenance >/dev/null 2>&1
```

Without a valid `JOB_DRAIN_TOKEN` the HTTP endpoints return `503` (disabled) or
`401`, so set one before relying on option A.

## 7. Install the widget on a site

In the admin UI create a **widget key** (an 8-digit number) and add your site's
origin to its allowed-origins list. Then drop this on any page:

```html
<script
  src="https://your-cdn/orc-chat.js"
  data-orc-key="48213907"
  data-orc-base="https://your-domain"
></script>
```

The allowed-origins list — not the key's secrecy — is what restricts use, since
the key is visible in page source.

## Notes & limits

- **Uploads live on one disk.** If the account moves hosts, copy `STORAGE_DIR`
  too. For multi-server setups, switch back to object storage.
- **Jobs run only as often as cron fires.** A document becomes searchable at the
  next drain, not instantly; keep the drain at one minute.
- **Backups:** export the database from phpMyAdmin and back up `STORAGE_DIR`.
- **Full-text:** MySQL `FULLTEXT` ignores words shorter than its minimum token
  size (default 3) and its own stopword list; this differs slightly from the
  previous Postgres behaviour.
