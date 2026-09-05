#!/usr/bin/env bash
# ClipForge setup for macOS and Linux.
#
# Hands off to scripts/setup.mjs, which holds the actual logic so this and
# setup.bat cannot drift apart.
set -euo pipefail
cd "$(dirname "$0")"

if ! command -v node >/dev/null 2>&1; then
  cat <<'MSG'

  Node.js is not installed, and ClipForge needs it.

  Install the LTS version from:  https://nodejs.org

  Or with a package manager:
    macOS          brew install node
    Debian/Ubuntu  sudo apt-get install -y nodejs npm
    Fedora         sudo dnf install -y nodejs

  Then run ./setup.sh again.

MSG
  exit 1
fi

if [ ! -f scripts/setup.mjs ]; then
  echo
  echo "  This copy of setup.sh is on its own - the rest of ClipForge is missing."
  echo
  echo "  setup.sh has to sit inside the project folder, next to package.json."
  echo "  Clone the project, or download and extract the ZIP, then run it there."
  echo
  echo "  Looked in: $PWD"
  echo
  exit 1
fi

exec node scripts/setup.mjs "$@"
