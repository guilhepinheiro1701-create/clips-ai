#!/usr/bin/env bash
# Start ClipForge. Run ./setup.sh first if you have not already.
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -f .env ] || [ ! -d node_modules ]; then
  echo
  echo "  ClipForge has not been set up yet."
  echo "  Run ./setup.sh first."
  echo
  exit 1
fi

echo "Starting ClipForge on http://localhost:3000 (Ctrl+C to stop)"
exec npm run dev
