#!/usr/bin/env bash
# Runs on the server, from the deploy directory (default /opt/nexus), called by
# .github/workflows/deploy.yml over SSH:
#
#   ./remote-deploy.sh <app-image> <migrate-image> <public-origin>
#
# 1. Creates .env once, with secrets generated here (they never pass through GitHub).
# 2. Backs up the database and the attachment volume before touching anything.
# 3. Pulls the new images and restarts: db stays up, migrate runs to completion first,
#    then app and collab. Volumes are never removed.
# 4. Waits for both services to answer on loopback, or fails.
set -euo pipefail

APP_IMAGE=${1:?app image}
MIGRATE_IMAGE=${2:?migrate image}
ORIGIN=${3:?public origin, e.g. https://nexus.example.com}
KEEP_BACKUPS=${KEEP_BACKUPS:-14}

cd "$(dirname "$0")"
umask 077

compose() { docker compose -f docker-compose.yml -f docker-compose.server.yml --profile prod "$@"; }

# --- 1. .env: generated once, then only the image tags and origin are updated -------------
if [ ! -f .env ]; then
  echo "deploy: creating .env with fresh secrets"
  {
    echo "POSTGRES_PASSWORD=$(openssl rand -hex 32)"
    echo "APP_DB_PASSWORD=$(openssl rand -hex 32)"
    echo "BETTER_AUTH_SECRET=$(openssl rand -base64 32)"
    echo "NEXUS_ALLOW_SIGNUP=false"
  } > .env
fi

set_env() { # key value: replace or append, without printing the value
  local key=$1 value=$2
  if grep -q "^${key}=" .env; then
    local tmp; tmp=$(mktemp ./.env.XXXXXX)
    awk -v k="$key" -v v="$value" -F= 'BEGIN{OFS="="} $1==k {print k, v; next} {print}' .env > "$tmp"
    mv "$tmp" .env
  else
    echo "${key}=${value}" >> .env
  fi
}
set_env NEXUS_IMAGE "$APP_IMAGE"
set_env NEXUS_MIGRATE_IMAGE "$MIGRATE_IMAGE"
set_env BETTER_AUTH_URL "$ORIGIN"
if [ -n "${NEXUS_ALLOW_SIGNUP:-}" ]; then set_env NEXUS_ALLOW_SIGNUP "$NEXUS_ALLOW_SIGNUP"; fi
# Host ports, when the server needs other ones than the defaults (3000, 3001).
if [ -n "${APP_PORT:-}" ]; then set_env APP_PORT "$APP_PORT"; fi
if [ -n "${COLLAB_PORT:-}" ]; then set_env COLLAB_PORT "$COLLAB_PORT"; fi
chmod 600 .env

# --- 2. Backup (skipped on the very first deploy, when there is no database yet) ----------
mkdir -p backups
if [ -n "$(compose ps -q db 2>/dev/null)" ]; then
  stamp=$(date -u +%Y%m%dT%H%M%SZ)
  echo "deploy: backing up database and attachments ($stamp)"
  compose exec -T db pg_dump -U nexus -d nexus --format=custom > "backups/nexus-$stamp.dump"
  if [ -n "$(compose ps -q app 2>/dev/null)" ]; then
    compose exec -T app tar czf - -C /data . > "backups/nexus-data-$stamp.tgz"
  fi
  # Keep the newest $KEEP_BACKUPS of each kind.
  ls -1t backups/nexus-*.dump 2>/dev/null | tail -n +$((KEEP_BACKUPS + 1)) | xargs -r rm -f
  ls -1t backups/nexus-data-*.tgz 2>/dev/null | tail -n +$((KEEP_BACKUPS + 1)) | xargs -r rm -f
fi

# --- 3. Pull and restart -----------------------------------------------------------------
# NEXUS_SKIP_PULL=1: images were loaded by hand (docker load), not pulled from GHCR.
[ -n "${NEXUS_SKIP_PULL:-}" ] || compose pull --quiet migrate app collab
# app and collab depend on migrate completing successfully, so `up` runs it first and stops
# with an error when a migration fails. No --wait: it treats the exited migrate as a failure
# on some Compose versions; step 4 checks the services instead.
compose up -d --no-build --remove-orphans

# --- 4. Loopback health check -------------------------------------------------------------
APP_PORT=$(grep -E '^APP_PORT=' .env | cut -d= -f2- || true)
COLLAB_PORT=$(grep -E '^COLLAB_PORT=' .env | cut -d= -f2- || true)
for url in "http://127.0.0.1:${APP_PORT:-3000}/login" "http://127.0.0.1:${COLLAB_PORT:-3001}/healthz"; do
  ok=
  for _ in $(seq 1 90); do
    if curl -fsS -o /dev/null "$url"; then ok=1; break; fi
    sleep 2
  done
  [ -n "$ok" ] || { echo "deploy: $url did not answer" >&2; compose ps; compose logs --tail 80 app collab migrate >&2; exit 1; }
done

# Only this app's images that no container uses and that are older than a week.
docker image prune -af --filter "label=org.opencontainers.image.source=https://github.com/SyahrulApr86/Nexus" --filter "until=168h" >/dev/null || true
echo "deploy: done ($APP_IMAGE)"
