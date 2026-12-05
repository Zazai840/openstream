#!/usr/bin/env bash
#
# Compiles the call helper (native/call-helper) and stages the binary at
# resources/bin/call-helper. Swift-only, no external deps; safe to re-run.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"

PKG_DIR="$ROOT/native/call-helper"
BIN_DIR="$ROOT/resources/bin"
OUT_PATH="$BIN_DIR/call-helper"

echo "==> call-helper"
swift build --package-path "$PKG_DIR" -c release

BUILT_BIN_DIR="$(swift build --package-path "$PKG_DIR" -c release --show-bin-path)"

mkdir -p "$BIN_DIR"
cp "$BUILT_BIN_DIR/call-helper" "$OUT_PATH"
chmod +x "$OUT_PATH"

echo "==> done: $OUT_PATH"
