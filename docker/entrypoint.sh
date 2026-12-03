#!/bin/sh
# Bring the database schema up to date before the server accepts traffic.
#
# Postgres is marked healthy by Compose before it will necessarily accept our
# credentials, so retry rather than crash-looping the container on a race that
# resolves itself in a second or two.
set -e

# A schema change that drops data goes through by default, as it always has.
# Where the data has to outlive updates (Umbrel), DB_ACCEPT_DATA_LOSS=false
# makes such a change stop the start, with Prisma's explanation in the log.
accept="--accept-data-loss"
if [ "${DB_ACCEPT_DATA_LOSS:-true}" = "false" ]; then accept=""; fi

echo "[entrypoint] applying database schema..."
attempt=1
until npx prisma db push --skip-generate $accept; do
  if [ "$attempt" -ge 15 ]; then
    echo "[entrypoint] could not apply the schema after $attempt attempts (see the error above); giving up." >&2
    exit 1
  fi
  echo "[entrypoint] schema not applied yet (attempt $attempt), retrying in 2s..."
  attempt=$((attempt + 1))
  sleep 2
done

echo "[entrypoint] schema is up to date."
exec "$@"
