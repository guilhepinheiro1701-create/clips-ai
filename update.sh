#!/usr/bin/env bash
# Update ClipForge to the latest version, keeping your .env and your videos.
set -euo pipefail
cd "$(dirname "$0")"

if [ ! -f scripts/update.mjs ]; then
  echo
  echo "  This copy of update.sh is on its own - the rest of ClipForge is missing."
  echo "  Run it from inside the project folder, next to package.json."
  echo
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo
  echo "  Node.js is not installed, and ClipForge needs it."
  echo "  Install the LTS version from https://nodejs.org"
  echo
  exit 1
fi

exec node scripts/update.mjs "$@"
