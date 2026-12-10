# syntax=docker/dockerfile:1

# Monorepo build: the web app and collab service live in apps/web, shared code in packages/core.

FROM node:25-alpine AS base
RUN corepack enable
WORKDIR /app

# --- Dependencies (full, incl. dev: needed for build and migrations) ---
# The package store and pnpm's metadata cache live in BuildKit cache mounts, outside every layer: only node_modules ends up
# in the image. `pnpm fetch` needs nothing but the lockfile, so it is skipped until that changes.
FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
# pnpm checks that every patch named in pnpm-workspace.yaml exists, even for packages the image skips.
COPY patches ./patches
RUN --mount=type=cache,id=nexus-pnpm,target=/pnpm-store --mount=type=cache,id=nexus-pnpm-cache,target=/root/.cache/pnpm \
    pnpm fetch --frozen-lockfile --store-dir /pnpm-store
COPY . .
# The web app and what it depends on (packages/core); other workspace apps are not installed.
RUN --mount=type=cache,id=nexus-pnpm,target=/pnpm-store --mount=type=cache,id=nexus-pnpm-cache,target=/root/.cache/pnpm \
    pnpm install --frozen-lockfile --offline --store-dir /pnpm-store --filter "@nexus/web..."

# --- Build the Next.js standalone server ---
FROM deps AS build
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /app/apps/web
RUN pnpm build
# Real-time collaboration service: one self-contained bundle, run by compose service "collab".
RUN node collab/build.mjs

# --- One-shot migration runner (docker compose service "migrate") ---
# Only the migration script, the SQL files and the two packages it imports (neither has runtime
# dependencies). Built from deps it carried the whole workspace store, mobile packages included (3.5 GB).
FROM node:25-alpine AS migrate
WORKDIR /app/apps/web
COPY --from=deps /app/apps/web/node_modules/drizzle-orm ./node_modules/drizzle-orm
COPY --from=deps /app/apps/web/node_modules/postgres ./node_modules/postgres
COPY --from=deps /app/apps/web/drizzle ./drizzle
COPY --from=deps /app/apps/web/scripts/migrate.mjs ./scripts/migrate.mjs
CMD ["node", "scripts/migrate.mjs"]

# --- Minimal runtime image ---
FROM node:25-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
RUN addgroup -S nexus && adduser -S nexus -G nexus
# Attachment storage (NEXUS_DATA_DIR). A new named volume mounted here copies this owner and mode.
RUN mkdir -p /data && chown nexus:nexus /data && chmod 750 /data
ENV NEXUS_DATA_DIR=/data
# The standalone output mirrors the monorepo (outputFileTracingRoot): apps/web/server.js plus the
# traced node_modules at its root. Static files and public/ go next to server.js.
COPY --from=build --chown=nexus:nexus /app/apps/web/.next/standalone ./
COPY --from=build --chown=nexus:nexus /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=build --chown=nexus:nexus /app/apps/web/public ./apps/web/public
COPY --from=build --chown=nexus:nexus /app/apps/web/build/collab/server.mjs ./collab/server.mjs
USER nexus
EXPOSE 3000
CMD ["node", "apps/web/server.js"]
