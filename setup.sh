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

exec node scripts/setup.mjs "$@"
