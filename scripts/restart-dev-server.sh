#!/usr/bin/env bash
# Stop any running production server, wait for the port to free, start a fresh
# one and block until it actually answers. Used while developing so a stale
# server can never serve chunks from a previous build.
set -u
PORT="${PORT:-3000}"
LOG="${LOG:-/tmp/next.log}"

pkill -f "next-server" 2>/dev/null
pkill -f "next start" 2>/dev/null

for _ in $(seq 1 30); do
  if ! (exec 3<>/dev/tcp/127.0.0.1/"$PORT") 2>/dev/null; then break; fi
  sleep 0.5
done

PORT="$PORT" npx next start > "$LOG" 2>&1 &

for _ in $(seq 1 60); do
  code=$(curl -s -o /dev/null -w '%{http_code}' "http://localhost:$PORT/login" 2>/dev/null)
  if [ "$code" = "200" ]; then
    echo "server ready on :$PORT"
    exit 0
  fi
  sleep 0.5
done

echo "server failed to start; last 20 log lines:" >&2
tail -20 "$LOG" >&2
exit 1
