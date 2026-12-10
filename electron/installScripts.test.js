// Intent: the build should be easy to do. These pin the two
// behaviours of the install flow that can be exercised without a real build:
// it refuses early with a plain message when a prerequisite is missing, and
// the signing step makes its certificate once, reuses it, and never touches the
// login keychain. The real Keychain/codesign behaviour is proved live, not here.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const LOGIN = "/Users/someone/Library/Keychains/login.keychain-db";

function scratch() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "openstream-install-test-"));
}

function stub(dir, name, body) {
  const file = path.join(dir, name);
  fs.writeFileSync(file, `#!/bin/bash\n${body}\n`, { mode: 0o755 });
}

function runCheck(overrides) {
  const bin = scratch();
  const calls = path.join(bin, "calls.log");
  const defaults = {
    uname: 'echo arm64',
    sw_vers: 'echo 15.6.1',
    node: 'echo v26.7.0',
    npm: `echo "npm $*" >> "${calls}"`,
    "xcode-select": "exit 0",
    swift: "exit 0",
  };
  for (const [name, body] of Object.entries({ ...defaults, ...overrides })) stub(bin, name, body);
  // /usr/bin and /bin only for sort/head/printf/awk: node and friends come from the stubs.
  const result = spawnSync("/bin/bash", [path.join(ROOT, "install.sh"), "--check"], {
    env: { PATH: `${bin}:/usr/bin:/bin`, HOME: bin },
    encoding: "utf8",
  });
  const npmCalled = fs.existsSync(calls);
  fs.rmSync(bin, { recursive: true, force: true });
  return { ...result, npmCalled };
}

test("install.sh --check passes when every prerequisite is present", () => {
  const r = runCheck({});
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /All prerequisites are in place/);
});

for (const [label, overrides, message] of [
  ["Node older than 22.12", { node: "echo v20.11.0" }, /Node 22\.12 or newer is required \(this is 20\.11\.0\)/],
  ["Node 22.5, below the 22.12 minimum", { node: "echo v22.5.1" }, /Node 22\.12 or newer is required/],
  ["no Xcode command line tools", { "xcode-select": "exit 2" }, /xcode-select --install/],
  ["an Intel Mac", { uname: "echo x86_64" }, /Apple Silicon/],
  ["macOS 13", { sw_vers: "echo 13.6" }, /macOS 14 or newer/],
]) {
  test(`install.sh refuses ${label} with a plain message and runs nothing`, () => {
    const r = runCheck(overrides);
    assert.equal(r.status, 1);
    assert.match(r.stderr, message);
    assert.equal(r.npmCalled, false);
  });
}

test("install.sh lists every missing prerequisite at once", () => {
  const r = runCheck({ node: "echo v18.0.0", "xcode-select": "exit 2" });
  assert.match(r.stderr, /Node 22\.12/);
  assert.match(r.stderr, /command line tools/);
});

function runSign({ failCreate = false } = {}) {
  const dir = scratch();
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  const log = path.join(dir, "calls.log");
  const state = path.join(dir, "identity-made");
  const home = path.join(dir, "home");
  fs.mkdirSync(home);
  const keychain = path.join(home, "signing", "openstream-signing.keychain-db");

  stub(bin, "security", `
echo "security $*" >> "${log}"
case "$1" in
  list-keychains) [ "$2 $3" = "-d user" ] && [ -z "$4" ] && echo '    "${LOGIN}"' ;;
  create-keychain) ${failCreate ? "exit 1" : `mkdir -p "$(dirname "\${@: -1}")"; touch "\${@: -1}"`} ;;
  import) touch "${state}" ;;
  find-identity) [ -f "${state}" ] && echo '  1) ABCDEF0123456789ABCDEF0123456789ABCDEF01 "OpenStream Local Signing"' ;;
esac
exit 0`);
  // A non-system openssl first on PATH (Homebrew OpenSSL 3) makes PKCS12 files macOS cannot import.
  stub(bin, "openssl", "echo wrong openssl used >&2; exit 1");
  stub(bin, "codesign", `
echo "codesign $*" >> "${log}"
case "$*" in *"-dr -"*) echo "designated => identifier \\"com.openstream.app\\" and certificate leaf = H\\"ABCDEF\\"" ;; esac
exit 0`);

  const app = path.join(dir, "OpenStream.app");
  const helper = path.join(app, "Contents", "Frameworks", "Electron Framework.framework", "Helpers", "helper");
  fs.mkdirSync(path.dirname(helper), { recursive: true });
  // sign-app.sh signs only what `file` calls Mach-O, and /usr/bin/true is ELF on Linux,
  // so the stand-in carries a 64-bit arm64 Mach-O header (magic cf fa ed fe) instead.
  fs.writeFileSync(
    helper,
    Buffer.from("cffaedfe0c000001000000000200000000000000000000000000000000000000", "hex"),
    { mode: 0o755 },
  );
  fs.mkdirSync(path.join(app, "Contents", "MacOS"), { recursive: true });

  const run = () =>
    spawnSync("/bin/bash", [path.join(ROOT, "scripts", "sign-app.sh"), app], {
      env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home, OPENSTREAM_SIGNING_DIR: path.join(home, "signing") },
      encoding: "utf8",
    });
  const readLog = () => (fs.existsSync(log) ? fs.readFileSync(log, "utf8").split("\n").filter(Boolean) : []);
  return { run, readLog, keychain, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test("sign-app.sh makes the certificate once and reuses it on the next build", () => {
  const s = runSign();
  try {
    const first = s.run();
    assert.equal(first.status, 0, first.stderr);
    const creates = () => s.readLog().filter((l) => l.startsWith("security create-keychain")).length;
    assert.equal(creates(), 1);
    const second = s.run();
    assert.equal(second.status, 0, second.stderr);
    assert.equal(creates(), 1, "a rebuild must not create a second certificate");
    assert.match(second.stdout, /reusing the local signing certificate/);
    assert.match(second.stdout, /certificate leaf = H"ABCDEF"/);
  } finally {
    s.cleanup();
  }
});

test("sign-app.sh never reads or writes the login keychain and restores the search list", () => {
  const s = runSign();
  try {
    s.run();
    const lines = s.readLog();
    const keychainCalls = lines.filter((l) => /^security (create-keychain|import|set-key-partition-list|unlock-keychain|set-keychain-settings)/.test(l));
    assert.ok(keychainCalls.length >= 4);
    for (const l of keychainCalls) assert.ok(l.includes(s.keychain), `targets the dedicated keychain: ${l}`);
    assert.ok(lines.every((l) => !/delete-|default-keychain|login\.keychain.*(import|unlock)/.test(l)));
    assert.ok(lines.includes(`security list-keychains -d user -s ${LOGIN}`), "search list restored to its original entries");
    // codesign cannot find a self-signed identity unless its keychain is on the search list while it signs.
    const added = lines.indexOf(`security list-keychains -d user -s ${LOGIN} ${s.keychain}`);
    const firstSign = lines.findIndex((l) => l.startsWith("codesign --force"));
    assert.ok(added >= 0 && added < firstSign, "keychain is on the search list before the first codesign");
    assert.equal(lines[lines.length - 1].startsWith("codesign"), false);
    assert.equal(lines.lastIndexOf(`security list-keychains -d user -s ${LOGIN}`) > firstSign, true, "restored after signing");
  } finally {
    s.cleanup();
  }
});

test("sign-app.sh signs nested code before the bundle that contains it", () => {
  const s = runSign();
  try {
    s.run();
    const signed = s.readLog().filter((l) => l.startsWith("codesign --force"));
    const idx = (suffix) => signed.findIndex((l) => l.endsWith(suffix));
    const helper = idx("/helper");
    const framework = idx("Electron Framework.framework");
    assert.ok(helper >= 0 && framework >= 0);
    assert.ok(helper < framework);
    assert.match(signed[signed.length - 1], /OpenStream\.app$/);
  } finally {
    s.cleanup();
  }
});

// Intent: K of the release audit - the hardened runtime is what makes macOS ignore
// DYLD_* injection and debugger attach, so every signature must carry it and the
// entitlements the helpers need (JIT for V8, microphone, Electron's own libraries).
test("sign-app.sh signs every binary with the hardened runtime and the entitlements file", () => {
  const s = runSign();
  try {
    s.run();
    const signed = s.readLog().filter((l) => l.startsWith("codesign --force"));
    assert.ok(signed.length >= 3);
    for (const l of signed) {
      assert.match(l, /--options runtime/);
      const file = l.match(/--entitlements (.+?\.plist)/)?.[1];
      assert.ok(file && fs.existsSync(file), `entitlements file exists: ${l}`);
    }
  } finally {
    s.cleanup();
  }
});

test("sign-app.sh fails, rather than leaving an unsigned app, when the keychain cannot be created", () => {
  const s = runSign({ failCreate: true });
  try {
    const r = s.run();
    assert.notEqual(r.status, 0);
    assert.equal(s.readLog().some((l) => l.startsWith("codesign --force")), false);
  } finally {
    s.cleanup();
  }
});

// Intent: OPEN-59 part 2 - install output fits one screen (one line per step,
// full log in a file) and ends with the "It worked" link from package.json.
function runInstall({ failPackaging = false } = {}) {
  const dir = scratch();
  const root = path.join(dir, "repo");
  const bin = path.join(dir, "bin");
  const dest = path.join(dir, "Applications");
  fs.mkdirSync(path.join(root, "scripts"), { recursive: true });
  fs.mkdirSync(bin);
  fs.mkdirSync(dest);
  fs.copyFileSync(path.join(ROOT, "install.sh"), path.join(root, "install.sh"));
  fs.copyFileSync(path.join(ROOT, "package.json"), path.join(root, "package.json"));
  fs.writeFileSync(path.join(root, "scripts", "sign-app.sh"), "echo signing noise\n");
  const defaults = {
    uname: "echo arm64",
    sw_vers: "echo 15.6.1",
    node: "echo v26.7.0",
    "xcode-select": "exit 0",
    swift: "exit 0",
    osascript: "exit 0",
    pgrep: "exit 1",
    ditto: 'cp -R "$1" "$2"',
    npm: failPackaging
      ? 'echo "npm noise $1"; [ "$1" = ci ] || { echo "vite: build exploded" >&2; exit 1; }'
      : `echo "npm noise $1"; [ "$1" = ci ] || mkdir -p "${root}/release/mac-arm64/OpenStream.app"`,
  };
  for (const [name, body] of Object.entries(defaults)) stub(bin, name, body);
  const result = spawnSync("/bin/bash", [path.join(root, "install.sh")], {
    env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, OPENSTREAM_INSTALL_DIR: dest },
    encoding: "utf8",
  });
  const log = fs.readFileSync(path.join(root, "install.log"), "utf8");
  const installed = fs.existsSync(path.join(dest, "OpenStream.app"));
  fs.rmSync(dir, { recursive: true, force: true });
  return { ...result, log, installed };
}

test("install.sh prints one line per step, keeps tool output in the log and ends with the It worked link", () => {
  const r = runInstall();
  assert.equal(r.status, 0, r.stderr);
  const url = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).itWorkedUrl;
  assert.match(r.stdout, /\[1\/4\] Installing dependencies.* done \(\d+s\)/);
  assert.match(r.stdout, /\[4\/4\] Installing to .* done/);
  assert.doesNotMatch(r.stdout, /npm noise|signing noise/);
  assert.match(r.log, /npm noise ci[\s\S]*signing noise/);
  assert.ok(r.stdout.trimEnd().split("\n").length <= 20, "fits one screen");
  assert.ok(r.stdout.includes(`Did it work? Tell us: ${url}`));
  assert.ok(r.installed);
});

test("install.sh shows the end of the log and stops when a step fails", () => {
  const r = runInstall({ failPackaging: true });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /\[2\/4\] Packaging the app \.\.\. failed/);
  assert.match(r.stderr, /vite: build exploded/);
  assert.doesNotMatch(r.stdout, /\[3\/4\]|Did it work/);
  assert.equal(r.installed, false);
});

// Intent: the app's one-click update rebuilds with ./install.sh --reopen, and a
// build that fails leaves the old app untouched.
function runUpdate(t, { failPackaging = false, env = {} } = {}) {
  const dir = scratch();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'the "source" folder');
  const bin = path.join(dir, "bin");
  const dest = path.join(dir, "Applications");
  const app = path.join(dest, "OpenStream.app");
  const built = path.join(root, "release", "mac-arm64", "OpenStream.app");
  const opened = path.join(dir, "opened.log");
  fs.mkdirSync(path.join(root, "scripts"), { recursive: true });
  fs.mkdirSync(path.join(root, ".git"));
  fs.mkdirSync(bin);
  fs.mkdirSync(app, { recursive: true });
  fs.writeFileSync(path.join(app, "version"), "old");
  // What a previous build leaves behind.
  fs.mkdirSync(built, { recursive: true });
  fs.writeFileSync(path.join(built, "version"), "stale");
  fs.copyFileSync(path.join(ROOT, "install.sh"), path.join(root, "install.sh"));
  fs.copyFileSync(path.join(ROOT, "package.json"), path.join(root, "package.json"));
  fs.writeFileSync(path.join(root, "scripts", "sign-app.sh"), "true\n");
  // Two running apps: the one being replaced, and another copy elsewhere.
  // Each records the signal it was asked to quit with.
  const signalled = path.join(dir, "signal");
  const sleeper = (mark) => {
    const script = `trap 'echo USR2 > "${mark}"; exit' USR2; trap 'echo TERM > "${mark}"; exit' TERM; echo ready; exec >/dev/null 2>&1; for i in $(seq 300); do sleep 0.1; done`;
    const file = path.join(dir, "sleeper.sh");
    fs.writeFileSync(file, script);
    const started = spawnSync("/bin/bash", ["-c", `exec 3< <(/bin/bash "${file}" & echo $!); read -r a <&3; read -r b <&3; echo "$a $b"`], { encoding: "utf8" });
    return Number(started.stdout.split(/\s+/).find((word) => /^\d+$/.test(word)));
  };
  const running = sleeper(signalled);
  const other = sleeper(path.join(dir, "other-signal"));
  t.after(() => [running, other].forEach((pid) => { try { process.kill(pid); } catch {} }));
  fs.writeFileSync(path.join(dir, "exe"), `${app}/Contents/MacOS/OpenStream`);
  const stubs = {
    uname: "echo arm64",
    sw_vers: "echo 15.6.1",
    node: "echo v26.7.0",
    "xcode-select": "exit 0",
    swift: "exit 0",
    git: "echo 0123abc",
    ditto: 'cp -R "$1" "$2"',
    open: `echo "$1 $(cat "$1/version")" >> "${opened}"`,
    ps: `kill -0 ${running} 2>/dev/null && echo "${running} $(cat "${dir}/exe")"; echo "${other} /Applications/OpenStream.app/Contents/MacOS/OpenStream"`,
    npm: failPackaging
      ? '[ "$1" = ci ] || exit 1'
      : '[ "$1" = ci ] || { mkdir -p release/mac-arm64/OpenStream.app && echo new > release/mac-arm64/OpenStream.app/version; }',
  };
  for (const [name, body] of Object.entries(stubs)) stub(bin, name, body);
  const result = spawnSync("/bin/bash", [path.join(root, "install.sh"), "--reopen"], {
    env: { PATH: `${bin}:/usr/bin:/bin`, HOME: dir, OPENSTREAM_INSTALL_DIR: dest, ...env },
    encoding: "utf8",
    timeout: 20_000,
  });
  const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  return {
    ...result,
    root,
    bin,
    version: () => fs.readFileSync(path.join(app, "version"), "utf8").trim(),
    buildInfo: () => JSON.parse(fs.readFileSync(path.join(app, "Contents", "Resources", "build-info.json"), "utf8")),
    opened: () => (fs.existsSync(opened) ? fs.readFileSync(opened, "utf8").trim() : ""),
    app,
    signal: () => (fs.existsSync(signalled) ? fs.readFileSync(signalled, "utf8").trim() : ""),
    runningAlive: () => alive(running),
    otherAlive: () => alive(other),
  };
}

test("install.sh --reopen quits only the app it replaces, installs the new build and opens it", (t) => {
  const r = runUpdate(t, { env: { OPENSTREAM_QUIT_SIGNAL: "USR2" } });
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.signal(), "USR2");
  assert.equal(r.version(), "new");
  assert.equal(r.opened(), `${r.app} new`);
  assert.equal(r.runningAlive(), false);
  assert.equal(r.otherAlive(), true);
  assert.deepEqual(r.buildInfo(), {
    source: r.buildInfo().source,
    sha: "0123abc",
    path: `${r.bin}:/usr/bin:/bin`,
    signingDir: "",
  });
  assert.ok(r.buildInfo().source.endsWith('/the "source" folder'));
});

test("a failed packaging leaves the old app running, even with an earlier build in release/", (t) => {
  const r = runUpdate(t, { failPackaging: true });
  assert.equal(r.status, 1);
  assert.equal(r.version(), "old");
  assert.equal(r.runningAlive(), true);
  assert.equal(r.opened(), "");
});
