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
#   ./install.sh --reopen   quit the installed app once it is idle, replace it
#                           and open it again (what the app's Update runs)
#
# Env: OPENSTREAM_QUIT_SIGNAL   what --reopen sends the running app (default TERM)
#      OPENSTREAM_INSTALL_DIR   where to install (default /Applications)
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

REOPEN=0
if [ "${1:-}" = "--reopen" ]; then REOPEN=1; fi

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
  echo "### [$n/$STEPS] $label" >> "$LOG" # the app's update banner reads these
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

json_string() { printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'; }

# Steps run inside `if`, where `set -e` is off: each command that matters says
# `|| return 1`, or an earlier build left in release/ would be installed.
build_app() {
  npm run dist:app || return 1
  [ -d "$BUILT" ] || { echo "error: expected the app at $BUILT" >&2; return 1; }
  # What the app needs to look for updates and rebuild itself. Written before
  # signing, which seals it. A copy without git history gets none.
  local sha
  [ -e "$ROOT/.git" ] && sha="$(git -C "$ROOT" rev-parse HEAD)" || return 0
  mkdir -p "$BUILT/Contents/Resources" || return 1
  printf '{"source":"%s","sha":"%s","path":"%s","signingDir":"%s"}\n' \
    "$(json_string "$ROOT")" "$sha" "$(json_string "$PATH")" "$(json_string "${OPENSTREAM_SIGNING_DIR:-}")" \
    > "$BUILT/Contents/Resources/build-info.json"
}

# Processes running the copy being replaced, and no other OpenStream.
app_pids() {
  ps -axww -o pid=,comm= | awk -v exe="$DEST/Contents/MacOS/OpenStream" \
    '{ pid = $1; sub(/^ *[0-9]+ +/, ""); if ($0 == exe) print pid }'
}

quit_app() {
  if [ "$REOPEN" = 1 ]; then
    # A signal, not an Apple event. The app's Update asks for USR2, which it holds
    # until a dictation or call recording ends, so wait as long as a call can last.
    local pids
    pids="$(app_pids)"
    [ -z "$pids" ] || kill -"${OPENSTREAM_QUIT_SIGNAL:-TERM}" $pids
    for ((i = 0; i < 3600; i++)); do
      [ -z "$(app_pids)" ] && return 0
      sleep 1
    done
  else
    osascript -e 'tell application "OpenStream" to quit' >/dev/null 2>&1 || true
    for _ in 1 2 3 4 5 6 7 8 9 10; do
      pgrep -x OpenStream >/dev/null 2>&1 || return 0
      sleep 1
    done
  fi
  echo "error: OpenStream is still running. Quit it from its menu bar icon and run this again." >&2
  return 1
}

install_app() {
  # Copied beside the old app first, so a failed copy leaves it working.
  rm -rf "$DEST.new"
  ditto "$BUILT" "$DEST.new" || { rm -rf "$DEST.new"; return 1; }
  # Replacing the bundle under a running app would leave it half-updated.
  quit_app || { rm -rf "$DEST.new"; return 1; }
  rm -rf "$DEST" && mv "$DEST.new" "$DEST" || return 1
  if [ "$REOPEN" = 1 ]; then open "$DEST"; fi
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
