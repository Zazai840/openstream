#!/usr/bin/env bash
#
# Signs an OpenStream.app with a local, self-signed code-signing identity
# that is created once and then reused.
#
# Why: macOS ties the Microphone, Input Monitoring and Accessibility grants to
# the app's code signature. An unsigned or ad-hoc build gets a new identity on
# every rebuild, so the grants vanish each time. A self-signed certificate that
# never changes gives every rebuild the same identity, so the grants stay. It
# is not trusted by Gatekeeper and is not meant for distribution.
#
# The key lives in its own keychain file, never in the login keychain, so
# nothing the user already keeps there is read or changed and there is no
# password prompt. That keychain has an empty password and codesign may use its
# key without asking, so any process running as this user can sign its own
# binary as com.openstream.app. macOS would then give that binary OpenStream's
# Accessibility, Input Monitoring and Microphone grants without asking. The
# login keychain would carry about the same risk, so this is accepted.
#
# Every binary is signed with the hardened runtime and assets/entitlements.mac.plist,
# which makes macOS ignore DYLD_* injection and debugger attach. Library
# validation is off in the plist because a self-signed build has no team ID, so
# Electron's own frameworks would otherwise be refused.
#
# Usage: sign-app.sh path/to/OpenStream.app
# Env:   OPENSTREAM_SIGNING_DIR  where the keychain lives
#        (default ~/Library/Application Support/OpenStream/signing)
set -euo pipefail

APP="${1:-}"
if [ -z "$APP" ] || [ ! -d "$APP" ]; then
  echo "usage: sign-app.sh path/to/OpenStream.app" >&2
  exit 2
fi

SIGNING_DIR="${OPENSTREAM_SIGNING_DIR:-$HOME/Library/Application Support/OpenStream/signing}"
KEYCHAIN="$SIGNING_DIR/openstream-signing.keychain-db"
CERT_NAME="OpenStream Local Signing"
ENTITLEMENTS="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)/assets/entitlements.mac.plist"
# The system openssl on purpose: a Homebrew OpenSSL 3 first on PATH writes
# PKCS12 files with newer encryption that `security import` rejects as a wrong
# password.
OPENSSL=/usr/bin/openssl

ORIGINAL_KEYCHAINS=()
while IFS= read -r line; do
  line="${line#"${line%%[![:space:]]*}"}"; line="${line%\"}"; line="${line#\"}"
  [ -n "$line" ] && ORIGINAL_KEYCHAINS+=("$line")
done < <(security list-keychains -d user)

restore_search_list() {
  if [ "${#ORIGINAL_KEYCHAINS[@]}" -gt 0 ]; then
    security list-keychains -d user -s "${ORIGINAL_KEYCHAINS[@]}" >/dev/null
  fi
}
# However the script ends, the user's search list goes back to what it was.
trap restore_search_list EXIT

identity_hash() {
  [ -f "$KEYCHAIN" ] || return 0
  # Plain find-identity (not -v): a self-signed certificate is never "valid"
  # in the trust sense, but codesign signs with it fine.
  security find-identity -p codesigning "$KEYCHAIN" 2>/dev/null \
    | awk -v name="\"$CERT_NAME\"" 'index($0, name) { print $2; exit }'
}

create_identity() {
  echo "==> creating the local signing certificate (once)"
  mkdir -p "$SIGNING_DIR"
  chmod 700 "$SIGNING_DIR"
  local work p12_pass
  work="$(mktemp -d)"
  trap 'rm -rf "$work"' RETURN
  p12_pass="$("$OPENSSL" rand -hex 16)"

  # A config file rather than -addext: the openssl macOS ships is LibreSSL,
  # and older builds of it ignore -addext.
  cat > "$work/cert.cnf" <<CNF
[req]
distinguished_name = dn
x509_extensions = ext
prompt = no
[dn]
CN = $CERT_NAME
[ext]
basicConstraints = critical,CA:false
keyUsage = critical,digitalSignature
extendedKeyUsage = critical,codeSigning
CNF
  "$OPENSSL" req -x509 -newkey rsa:2048 -nodes -days 3650 -config "$work/cert.cnf" \
    -keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null
  "$OPENSSL" pkcs12 -export -inkey "$work/key.pem" -in "$work/cert.pem" \
    -name "$CERT_NAME" -passout "pass:$p12_pass" -out "$work/identity.p12"

  rm -f "$KEYCHAIN"
  security create-keychain -p "" "$KEYCHAIN"
  # create-keychain also adds the file to the search list; the EXIT trap
  # puts the list back.
  security set-keychain-settings "$KEYCHAIN"
  security unlock-keychain -p "" "$KEYCHAIN"
  security import "$work/identity.p12" -k "$KEYCHAIN" -P "$p12_pass" -T /usr/bin/codesign >/dev/null
  security set-key-partition-list -S apple-tool:,apple: -s -k "" "$KEYCHAIN" >/dev/null
}

HASH="$(identity_hash)"
if [ -z "$HASH" ]; then
  create_identity
  HASH="$(identity_hash)"
  if [ -z "$HASH" ]; then
    echo "error: the signing certificate was created but could not be found in $KEYCHAIN" >&2
    exit 1
  fi
else
  echo "==> reusing the local signing certificate"
  security unlock-keychain -p "" "$KEYCHAIN"
fi

# codesign cannot find a self-signed identity through --keychain alone ("The
# specified item could not be found in the keychain"); the keychain has to be
# on the search list while it signs. The EXIT trap takes it off again.
security list-keychains -d user -s "${ORIGINAL_KEYCHAINS[@]}" "$KEYCHAIN" >/dev/null

sign() {
  codesign --force --sign "$HASH" --keychain "$KEYCHAIN" --timestamp=none \
    --options runtime --entitlements "$ENTITLEMENTS" "$@"
}

echo "==> signing $(basename "$APP")"
# Inside-out: a bundle's signature seals what is inside it, so every nested
# executable and framework has to be signed before the thing that contains it.
# Deepest paths first gives that order without listing Electron's layout.
while IFS= read -r path; do
  sign "$path" >/dev/null
done < <(
  {
    find "$APP" -type f \( -perm -u+x -o -name "*.dylib" -o -name "*.so" \) -exec sh -c '
      for f; do file -b "$f" | grep -q "^Mach-O" && printf "%s\n" "$f"; done' _ {} +
    find "$APP" -type d \( -name "*.framework" -o -name "*.app" \) ! -path "$APP"
  } | awk '{ n = gsub("/", "/"); print n "\t" $0 }' | sort -rn | cut -f2-
)
sign "$APP"

codesign --verify --deep --strict "$APP"
echo "==> signed; identity: $(codesign -dr - "$APP" 2>&1 | sed -n 's/^designated => //p')"
