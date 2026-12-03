#!/usr/bin/env bash
#
# One command to build OpenStream from source and install it:
#
#   ./install.sh
#
# Checks the prerequisites, builds the app, signs it with a local certificate
# that is made once (so macOS keeps your permissions across rebuilds), and
# copies it into Applications. The 1 GiB rewrite model is not fetched here:
# the app downloads and verifies it itself the first time it opens.
#
#   ./install.sh --check    only check the prerequisites
#
# Env: OPENSTREAM_INSTALL_DIR   where to install (default /Applications)
#      OPENSTREAM_SIGNING_DIR   see scripts/sign-app.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_NAME="OpenStream.app"
MIN_NODE="22.12"

problems=()
need() { problems+=("$1"); }

version_at_least() { # version_at_least 22.12.1 22.12
  [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n1)" = "$2" ]
}

check_prerequisites() {
  if [ "$(uname -m)" != "arm64" ]; then
    need "OpenStream needs an Apple Silicon Mac (this one reports $(uname -m))."
  fi

  local macos
  macos="$(sw_vers -productVersion 2>/dev/null || echo 0)"
  if [ "${macos%%.*}" -lt 14 ]; then
    need "macOS 14 or newer is required (this is $macos). Update in System Settings > General > Software Update."
  fi

  if ! command -v node >/dev/null 2>&1; then
    need "Node $MIN_NODE or newer is missing. Install it from https://nodejs.org or with 'brew install node'."
  else
    local node_version
    node_version="$(node -v)"
    node_version="${node_version#v}"
    if ! version_at_least "$node_version" "$MIN_NODE"; then
      need "Node $MIN_NODE or newer is required (this is $node_version). Update it from https://nodejs.org or with 'brew upgrade node'."
    fi
  fi
  command -v npm >/dev/null 2>&1 || need "npm is missing; it comes with Node (https://nodejs.org)."

  if ! xcode-select -p >/dev/null 2>&1 || ! command -v swift >/dev/null 2>&1; then
    need "The Xcode command line tools are missing. Run 'xcode-select --install', wait for it to finish, then run this again."
  fi
}

check_prerequisites
if [ "${#problems[@]}" -gt 0 ]; then
  echo "OpenStream cannot be built yet:" >&2
  for p in "${problems[@]}"; do echo "  - $p" >&2; done
  exit 1
fi
if [ "${1:-}" = "--check" ]; then
  echo "All prerequisites are in place."
  exit 0
fi

cd "$ROOT"

echo "==> installing dependencies and building the helpers (the first run takes a few minutes)"
OPENSTREAM_SKIP_MODEL=1 npm ci

echo "==> packaging the app"
npm run dist:app

BUILT="$ROOT/release/mac-arm64/$APP_NAME"
[ -d "$BUILT" ] || { echo "error: expected the app at $BUILT" >&2; exit 1; }

bash "$ROOT/scripts/sign-app.sh" "$BUILT"

DEST_DIR="${OPENSTREAM_INSTALL_DIR:-/Applications}"
if [ ! -w "$DEST_DIR" ]; then
  DEST_DIR="$HOME/Applications"
  mkdir -p "$DEST_DIR"
  echo "    /Applications is not writable for you; installing to $DEST_DIR instead"
fi
DEST="$DEST_DIR/$APP_NAME"

# Replacing the bundle under a running app would leave it half-updated.
osascript -e 'tell application "OpenStream" to quit' >/dev/null 2>&1 || true
for _ in 1 2 3 4 5 6 7 8 9 10; do
  pgrep -x OpenStream >/dev/null 2>&1 || break
  sleep 1
done
if pgrep -x OpenStream >/dev/null 2>&1; then
  echo "error: OpenStream is still running. Quit it from its menu bar icon and run this again." >&2
  exit 1
fi

echo "==> installing to $DEST"
rm -rf "$DEST"
ditto "$BUILT" "$DEST"

cat <<DONE

OpenStream is installed at $DEST.

First time only: open it and press Allow on each step of the setup window
(Accessibility, Input Monitoring, Microphone). It then downloads the rewrite model (about 1 GB) and is ready.
Rebuilding with ./install.sh keeps those permissions, because it signs every
build with the same local certificate.
DONE
