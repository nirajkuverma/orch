# syntax=docker/dockerfile:1
# ---------------------------------------------------------------------------
# AI Chat Orchestrator — backend image for Railway (and any container host).
#
# Single stage on the full node:20 image (buildpack-deps base) so native prod
# modules such as argon2 compile if a prebuilt binary is unavailable. Dev deps
# are installed for the build, then pruned for runtime.
#
# The monorepo layout is preserved on purpose: at runtime the API serves the
# widget bundle via a path relative to packages/backend/dist, so
# packages/widget/dist must stay a sibling of packages/backend/dist.
# ---------------------------------------------------------------------------
FROM node:20-bookworm

RUN corepack enable
ENV PNPM_HOME=/pnpm
ENV PATH=/pnpm:$PATH
WORKDIR /app

# Install with dev deps present (tsc, vite, drizzle-kit are build-time only).
# A fresh install inside the image avoids reusing host (Windows) native builds.
COPY . .
RUN pnpm install --frozen-lockfile

# Build the packages the backend needs at runtime, in dependency order.
RUN pnpm --filter @orch/shared build \
 && pnpm --filter @orch/backend build \
 && pnpm --filter @orch/widget build \
 && pnpm --filter @orch/admin build \
 # tsc does not copy non-TS files: the migrator reads this from dist/db.
 && cp packages/backend/src/db/fulltext.sql packages/backend/dist/db/fulltext.sql \
 # Drop dev dependencies; keep the workspace layout + native prod modules.
 && pnpm prune --prod \
 && pnpm store prune 2>/dev/null || true

# Runtime config. API_PORT is what the server binds to; set the Railway
# service's target port to the same value (see docs/DEPLOY-RAILWAY.md).
ENV NODE_ENV=production
ENV API_PORT=8080
EXPOSE 8080

# Apply pending migrations (idempotent) then start the API.
CMD ["sh", "-c", "node packages/backend/dist/entrypoints/migrate.js && node packages/backend/dist/entrypoints/api.js"]
