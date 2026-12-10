#!/usr/bin/env bash
#
# Checks a built, signed OpenStream.app for the hardening that stops another
# local process borrowing its Microphone and Accessibility grants: Electron
# fuses off for run-as-node and the Node debug/options hooks, the hardened
# runtime flag, and a real DYLD_INSERT_LIBRARIES injection being ignored.
#
# Usage: verify-hardening.sh [path/to/OpenStream.app]   (default: /Applications)
# It launches the app for a few seconds with a scratch HOME, so the real
# settings are untouched.
set -euo pipefail

APP="${1:-/Applications/OpenStream.app}"
fail() { echo "FAIL: $1" >&2; exit 1; }

fuses="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && npx --no-install @electron/fuses read --app "$APP" 2>&1)"
for f in "RunAsNode is Disabled" "EnableNodeOptionsEnvironmentVariable is Disabled" \
  "EnableNodeCliInspectArguments is Disabled" "EnableEmbeddedAsarIntegrityValidation is Enabled" \
  "OnlyLoadAppFromAsar is Enabled"; do
  grep -q "$f" <<<"$fuses" || fail "fuse: expected '$f'"
done
echo "ok  fuses"

sig="$(codesign -dv "$APP" 2>&1)"
grep -q "flags=.*runtime" <<<"$sig" || fail "hardened runtime flag missing"
echo "ok  hardened runtime"

work="$(mktemp -d)"; trap 'rm -rf "$work"' EXIT
mkdir "$work/home"
cat > "$work/i.c" <<'C'
#include <stdio.h>
#include <stdlib.h>
__attribute__((constructor)) static void c(void) { FILE *f = fopen(getenv("MARK"), "a"); if (f) { fputs("x", f); fclose(f); } }
C
clang -dynamiclib -arch arm64 -o "$work/i.dylib" "$work/i.c"
codesign -s - "$work/i.dylib" 2>/dev/null
echo 'require("fs").writeFileSync(process.env.MARK + ".node", "x")' > "$work/r.js"

HOME="$work/home" MARK="$work/mark" DYLD_INSERT_LIBRARIES="$work/i.dylib" \
  NODE_OPTIONS="--require $work/r.js" ELECTRON_RUN_AS_NODE=1 \
  "$APP/Contents/MacOS/OpenStream" --inspect=9339 >/dev/null 2>&1 &
pid=$!
sleep 6
kill -0 "$pid" 2>/dev/null || fail "the app did not stay running"
[ ! -e "$work/mark" ] || fail "DYLD_INSERT_LIBRARIES injected a library"
[ ! -e "$work/mark.node" ] || fail "NODE_OPTIONS ran code in the app"
lsof -nP -iTCP:9339 -sTCP:LISTEN >/dev/null 2>&1 && fail "--inspect opened a debugger port"
kill "$pid" 2>/dev/null || true
wait "$pid" 2>/dev/null || true
pkill -f "$APP/Contents/MacOS" 2>/dev/null || true
echo "ok  the app runs, and library injection, NODE_OPTIONS, run-as-node and --inspect do nothing"
