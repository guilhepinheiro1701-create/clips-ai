#!/bin/sh
# Bring the database schema up to date before the server accepts traffic.
#
# Postgres is marked healthy by Compose before it will necessarily accept our
# credentials, so retry rather than crash-looping the container on a race that
# resolves itself in a second or two.
set -e

echo "[entrypoint] applying database schema..."
attempt=1
until npx prisma db push --skip-generate --accept-data-loss; do
  if [ "$attempt" -ge 15 ]; then
    echo "[entrypoint] database is still unreachable after $attempt attempts; giving up." >&2
    exit 1
  fi
  echo "[entrypoint] database not ready (attempt $attempt), retrying in 2s..."
  attempt=$((attempt + 1))
  sleep 2
done

echo "[entrypoint] schema is up to date."
exec "$@"
