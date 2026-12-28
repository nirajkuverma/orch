# Deploying on Railway (Docker + managed MySQL)

This app also runs on [Railway](https://railway.com) as a container: one Node
service built from the repo [Dockerfile](../Dockerfile), a managed **MySQL**
service, a **Volume** for uploaded files, and **cron** services to drain the
background-job queue (there is no long-running worker).

The repo already contains everything Railway needs:

- [`Dockerfile`](../Dockerfile) — builds `@orch/shared`, `@orch/backend` and the
  widget bundle, runs migrations on boot, then starts the API.
- [`railway.json`](../railway.json) — tells Railway to build from the Dockerfile
  and health-check `/healthz`.
- [`.dockerignore`](../.dockerignore) — keeps host `node_modules`/secrets out of
  the image.

> You do the clicks in the Railway dashboard — Railway builds on every push to
> `main`. The alternative CLI flow (`railway up`) is at the end.

---

## 1. Create the project from GitHub

1. Railway → **New Project** → **Deploy from GitHub repo** → pick
   `nirajkuverma/orch` (authorize Railway for the repo if asked).
2. Railway detects `railway.json` + the Dockerfile and creates one service.
   It will fail the first build/boot until MySQL and the env vars exist —
   that's expected; finish the steps below, then redeploy.

## 2. Add the MySQL database

In the project canvas → **New** → **Database** → **Add MySQL**. Railway
provisions it with a `MYSQL_URL` variable (a ready `mysql://…` connection
string).

## 3. Add a Volume for uploads

Uploaded knowledge files live on local disk, so without a volume every redeploy
wipes them.

- Select the **backend service** → **Variables/Settings** → **Volumes** →
  **New Volume**.
- Mount path: **`/data`**.

The app's `STORAGE_DIR` will point at `/data/uploads` (set below); it creates
the subdirectory itself.

## 4. Set the service variables

On the **backend service** → **Variables**, add these. For the two secrets and
the token, generate strong random values (commands below), or ask me to mint
them for you.

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | `${{MySQL.MYSQL_URL}}` *(reference — type it exactly; Railway links it to the MySQL service)* |
| `STORAGE_DIR` | `/data/uploads` |
| `NODE_ENV` | `production` |
| `API_PORT` | `8080` |
| `PUBLIC_API_BASE_URL` | `https://<your-service>.up.railway.app` *(fill in after step 6, then redeploy)* |
| `CDN_BASE_URL` | `https://<your-service>.up.railway.app/widget` |
| `MASTER_ENCRYPTION_KEY` | 32 random bytes, base64 |
| `AUTH_SECRET` | 48 random bytes, base64 |
| `JOB_DRAIN_TOKEN` | a long random token |
| `TRUSTED_PROXIES` | `0.0.0.0/0` *(Railway terminates TLS at its proxy; this trusts `x-forwarded-for` so client IPs/rate-limits are correct)* |
| `MASTER_KEY_VERSION` | `1` |

Generate the secrets locally:

```sh
openssl rand -base64 32   # MASTER_ENCRYPTION_KEY
openssl rand -base64 48   # AUTH_SECRET
openssl rand -base64 24   # JOB_DRAIN_TOKEN
```

> `MASTER_ENCRYPTION_KEY` and `AUTH_SECRET` are permanent: changing
> `MASTER_ENCRYPTION_KEY` makes already-stored provider secrets undecryptable,
> and changing `AUTH_SECRET` invalidates every admin session. Set them once and
> keep a backup.

## 5. Set the target port

Backend service → **Settings → Networking**. If Railway didn't auto-detect it,
set the **target port to `8080`** (matches `API_PORT`), then **Generate Domain**
to get the public `*.up.railway.app` URL.

## 6. Deploy and verify

Trigger a redeploy (push to `main`, or **Deploy** in the dashboard). Then:

```sh
curl https://<your-service>.up.railway.app/healthz   # -> {"ok":true}
curl https://<your-service>.up.railway.app/readyz    # checks the DB
```

Go back to step 4 and set `PUBLIC_API_BASE_URL` / `CDN_BASE_URL` to the real
domain, then redeploy once more so snippets and the widget point at the right
host.

Seed a first admin login (optional) from the service **shell** / a one-off
command:

```sh
node packages/backend/dist/entrypoints/seed.js
```

## 7. Schedule the background jobs (cron)

There is no worker process, so jobs (document ingest, summaries, retention) are
drained by `drain.js`. Add **two cron services** in the same project, each built
from this same repo/image, with a cron schedule and a custom **start command**:

| Service | Cron schedule | Start command |
| --- | --- | --- |
| `drain` | `* * * * *` *(every minute)* | `node packages/backend/dist/entrypoints/drain.js` |
| `maintenance` | `30 3 * * *` *(daily 03:30)* | `node packages/backend/dist/entrypoints/drain.js maintenance` |

For each: **New → GitHub repo** (same repo) → **Settings** → set the **Cron
Schedule** and override the **Start Command** as above → add the same
`DATABASE_URL` (`${{MySQL.MYSQL_URL}}`), `STORAGE_DIR=/data/uploads`,
`MASTER_ENCRYPTION_KEY`, `NODE_ENV=production`, and attach the **same volume**
mounted at `/data`. These run `drain.js` directly against the DB, so they don't
need `JOB_DRAIN_TOKEN` or a public domain.

Notes:
- Railway starts a cron service as a one-off container on schedule and **won't
  start a new run while the previous one is still running**, so a slow drain
  can't pile up.
- Documents become searchable at the next drain, not instantly — keep `drain`
  frequent.
- Alternatively, skip the cron services and ping the HTTP endpoints from any
  external scheduler:
  `POST /internal/jobs/drain` and `/internal/jobs/maintenance` with header
  `x-job-token: <JOB_DRAIN_TOKEN>`.

## 8. Admin panel & widget

- The **admin SPA** (`packages/admin`) is a separate static Vite app that talks
  to this API. Deploy it as its own Railway static service (or Netlify/Vercel/
  any static host) built with `pnpm --filter @orch/admin build`, pointed at the
  API domain. It is not required for the backend to run.
- The **widget bundle** is served by this backend at
  `https://<your-service>.up.railway.app/widget/v1/orc-chat.js` — no separate
  CDN needed. Install it on a site per the README once you've created a widget
  key and allow-listed the site's origin in the admin UI.

---

## Appendix: deploy with the Railway CLI instead

```sh
npm i -g @railway/cli
railway login                 # opens a browser
railway init                  # or: railway link  (to an existing project)
railway add --database mysql  # provision MySQL
# set variables (repeat --set for each), e.g.:
railway variables --set "STORAGE_DIR=/data/uploads" --set "NODE_ENV=production" --set "API_PORT=8080"
railway up                    # builds the Dockerfile and deploys
```

Still attach a volume at `/data` and reference `DATABASE_URL` to the MySQL
service in the dashboard, and add the cron services as in step 7.
