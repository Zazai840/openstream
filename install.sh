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
# Each step prints one line; the full output goes to install.log.
#
#   ./install.sh --check    only check the prerequisites
#
# Env: OPENSTREAM_INSTALL_DIR   where to install (default /Applications)
#      OPENSTREAM_INSTALL_LOG   where the full log goes (default ./install.log)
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

LOG="${OPENSTREAM_INSTALL_LOG:-$ROOT/install.log}"
: > "$LOG"
STEPS=4
n=0
# One line per step; everything the step prints goes to the log, and a failure
# shows the end of the log, which is where the cause is.
step() { # step "what it does" command...
  local label="$1" started=$SECONDS
  shift
  n=$((n + 1))
  printf '[%d/%d] %s ... ' "$n" "$STEPS" "$label"
  echo "### $label" >> "$LOG"
  if "$@" >> "$LOG" 2>&1; then
    echo "done ($((SECONDS - started))s)"
  else
    echo "failed"
    echo "Last lines of $LOG:" >&2
    tail -n 15 "$LOG" >&2
    exit 1
  fi
}

BUILT="$ROOT/release/mac-arm64/$APP_NAME"
DEST_DIR="${OPENSTREAM_INSTALL_DIR:-/Applications}"
if [ ! -w "$DEST_DIR" ]; then
  DEST_DIR="$HOME/Applications"
  mkdir -p "$DEST_DIR"
fi
DEST="$DEST_DIR/$APP_NAME"

build_app() {
  npm run dist:app
  [ -d "$BUILT" ] || { echo "error: expected the app at $BUILT" >&2; return 1; }
}

install_app() {
  # Replacing the bundle under a running app would leave it half-updated.
  osascript -e 'tell application "OpenStream" to quit' >/dev/null 2>&1 || true
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    pgrep -x OpenStream >/dev/null 2>&1 || break
    sleep 1
  done
  if pgrep -x OpenStream >/dev/null 2>&1; then
    echo "error: OpenStream is still running. Quit it from its menu bar icon and run this again." >&2
    return 1
  fi
  rm -rf "$DEST"
  ditto "$BUILT" "$DEST"
}

step "Installing dependencies and building the helpers (first run: a few minutes)" \
  env OPENSTREAM_SKIP_MODEL=1 npm ci
step "Packaging the app" build_app
step "Signing it with the local certificate" bash "$ROOT/scripts/sign-app.sh" "$BUILT"
step "Installing to $DEST" install_app

IT_WORKED_URL="$(sed -n 's/.*"itWorkedUrl": *"\([^"]*\)".*/\1/p' "$ROOT/package.json")"

cat <<DONE

OpenStream is installed. Open it and press Allow on each step of the setup
window (Accessibility, Input Monitoring, Microphone). The app then downloads
a rewrite model (about 1 GB) and is ready. Rebuilding with ./install.sh keeps
those permissions. Full log: $LOG

Did it work? Tell us: $IT_WORKED_URL
DONE
