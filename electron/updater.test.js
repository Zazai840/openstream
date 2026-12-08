// Intent: the app prompts for an update when a new version is merged to main
// (prompt only when the version number rises), updates in one click, refuses a
// source folder with local changes, and waits for a dictation before quitting.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const { createUpdater, createQuitGate, readBuildInfo, isNewer } = require("./updater");

const ENV = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
const git = (dir, ...args) => execFileSync("git", ["-C", dir, ...args], { env: ENV, encoding: "utf8" }).trim();

// A stand-in installer in a real repository: records how it was run, writes its
// two step lines the way install.sh does (the progress line and the log mark land
// in the same file), and fails when told to.
const INSTALLER = `
printf '[1/4] Installing dependencies ... '
echo "### [1/4] Installing dependencies" >> "$OPENSTREAM_INSTALL_LOG"
printf 'done (13s)\\n[2/4] Packaging the app ... '
echo "### [2/4] Packaging the app" >> "$OPENSTREAM_INSTALL_LOG"
printf '%s\\n%s\\n%s\\n%s\\n' "$1" "$OPENSTREAM_INSTALL_DIR" "$PATH" "$OPENSTREAM_QUIT_SIGNAL" > ran.txt
[ ! -f fail ]
`;

// A stand-in for the two GitHub API answers the check reads, in GitHub's shape,
// built from the real repository. It knows no other address.
function githubApi(main, asked) {
  return async (url, { headers }) => {
    asked.push(`${headers.Accept} ${url}`);
    const answer = (body) => ({ ok: true, status: 200, json: async () => body });
    if (url === "https://api.test/contents/package.json?ref=main") {
      return answer(JSON.parse(git(main, "show", "main:package.json")));
    }
    const compare = /^https:\/\/api\.test\/compare\/([0-9a-f]+)\.\.\.main$/.exec(url);
    if (!compare) return { ok: false, status: 404 };
    const commits = git(main, "log", "--reverse", "--format=%P%x00%B%x01", `${compare[1]}..main`)
      .split("\x01")
      .filter((entry) => entry.trim())
      .map((entry) => {
        const [parents, message] = entry.trim().split("\0");
        return { commit: { message }, parents: parents.split(" ").map((sha) => ({ sha })) };
      });
    return answer({ total_commits: commits.length, commits });
  };
}

function release(main, version, subject) {
  fs.writeFileSync(path.join(main, "package.json"), JSON.stringify({ name: "openstream", version }));
  git(main, "add", "-A");
  git(main, "commit", "-q", "--allow-empty", "-m", subject);
}

function setup(t, extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openstream-update-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const main = path.join(dir, "main");
  fs.mkdirSync(main);
  git(main, "init", "-q", "-b", "main");
  fs.writeFileSync(path.join(main, "install.sh"), INSTALLER);
  fs.writeFileSync(path.join(main, ".gitignore"), "ran.txt\n");
  release(main, "0.0.1", "chore: first");
  const source = path.join(dir, "source folder");
  git(dir, "clone", "-q", main, source);
  let dismissed = null;
  const states = [];
  const asked = [];
  const options = {
    buildInfo: { source, sha: git(source, "rev-parse", "HEAD"), path: `${process.env.PATH}:/recorded/at/build` },
    currentVersion: "0.0.1",
    installDir: "/some/Applications",
    logPath: path.join(dir, "logs", "update.log"),
    getDismissed: () => dismissed,
    setDismissed: (v) => { dismissed = v; },
    onChange: (state) => states.push(state),
    repoUrl: main,
    apiUrl: "https://api.test",
    fetch: githubApi(main, asked),
    env: ENV,
    ...extra,
  };
  return { dir, main, source, states, asked, options, updater: createUpdater(options) };
}

async function settled(updater) {
  while (updater.state().phase === "updating") await new Promise((r) => setTimeout(r, 20));
  return updater.state();
}

test("a commit without a version rise is not offered; a higher version is, with its commits", async (t) => {
  const { main, updater } = setup(t);
  release(main, "0.0.1", "fix: no release yet");
  await updater.check();
  assert.deepEqual(updater.state(), { phase: "idle" });
  release(main, "0.0.2", "chore: release 0.0.2\n\nA body that is not part of the subject.");
  await updater.check();
  assert.deepEqual(updater.state(), {
    phase: "available",
    version: "0.0.2",
    total: 2,
    changes: ["chore: release 0.0.2", "fix: no release yet"],
  });
});

// Source: the approved plan's check - unauthenticated GitHub API, nothing run in
// the source folder, silent when offline or rate-limited.
test("the check asks GitHub only: it works without the source folder", async (t) => {
  const { main, source, asked, options, updater } = setup(t);
  release(main, "0.0.2", "chore: release 0.0.2");
  fs.rmSync(source, { recursive: true });
  await updater.check();
  assert.equal(updater.state().version, "0.0.2");
  assert.deepEqual(asked, [
    "application/vnd.github.raw+json https://api.test/contents/package.json?ref=main",
    `application/vnd.github+json https://api.test/compare/${options.buildInfo.sha}...main`,
  ]);
  await updater.update();
  assert.match(updater.state().reason, /no longer where you built it/);
});

for (const [name, fetch] of [
  ["offline", async () => { throw new TypeError("fetch failed"); }],
  ["rate-limited", async () => ({ ok: false, status: 403 })],
]) {
  test(`an ${name} check says nothing`.replace("an rate", "a rate"), async (t) => {
    const { states, updater } = setup(t, { fetch });
    await updater.check();
    assert.deepEqual(states, []);
  });
}

test("Later hides that version, across a restart, until a higher one", async (t) => {
  const { main, options, updater } = setup(t);
  release(main, "0.0.2", "chore: release 0.0.2");
  await updater.check();
  updater.later();
  const restarted = createUpdater(options);
  await restarted.check();
  assert.equal(restarted.state().phase, "idle");
  release(main, "0.0.3", "chore: release 0.0.3");
  await restarted.check();
  assert.equal(restarted.state().version, "0.0.3");
});

test("Update fast-forwards the source folder and runs install.sh --reopen with the build's PATH", async (t) => {
  const { main, source, updater } = setup(t);
  release(main, "0.0.2", "chore: release 0.0.2");
  await updater.check();
  fs.writeFileSync(path.join(source, "my notes.txt"), "untracked files do not block an update");
  await updater.update();
  assert.equal((await settled(updater)).phase, "idle");
  assert.equal(git(source, "rev-parse", "HEAD"), git(main, "rev-parse", "HEAD"));
  const [flag, dest, usedPath, quitSignal] = fs.readFileSync(path.join(source, "ran.txt"), "utf8").split("\n");
  assert.equal(flag, "--reopen");
  assert.equal(dest, "/some/Applications");
  assert.match(usedPath, /\/recorded\/at\/build$/);
  assert.equal(quitSignal, "USR2");
});

test("a failed build reports the step it reached", async (t) => {
  const { main, updater } = setup(t);
  fs.writeFileSync(path.join(main, "fail"), "");
  release(main, "0.0.2", "chore: release 0.0.2");
  await updater.check();
  await updater.update();
  assert.deepEqual(await settled(updater), {
    phase: "failed", version: "0.0.2", step: 2, steps: 4, label: "Packaging the app", reason: null, hasLog: true,
  });
});

for (const [name, spoil, reason] of [
  ["local changes", (source) => fs.appendFileSync(path.join(source, "install.sh"), "# edit\n"), /local changes/],
  ["another branch", (source) => git(source, "checkout", "-q", "-b", "experiment"), /branch experiment, not main/],
]) {
  test(`Update refuses a source folder with ${name} and changes nothing`, async (t) => {
    const { main, source, updater } = setup(t);
    release(main, "0.0.2", "chore: release 0.0.2");
    await updater.check();
    spoil(source);
    const head = git(source, "rev-parse", "HEAD");
    await updater.update();
    assert.equal(updater.state().phase, "failed");
    assert.match(updater.state().reason, reason);
    assert.equal(git(source, "rev-parse", "HEAD"), head);
    assert.equal(fs.existsSync(path.join(source, "ran.txt")), false);
  });
}

test("a build without build info never checks", async (t) => {
  const { dir, asked, options } = setup(t);
  const updater = createUpdater({ ...options, buildInfo: readBuildInfo(dir) });
  await updater.check();
  assert.deepEqual(asked, []);
});

// Rule: an update is offered only for a version higher than the installed one,
// where x.y.z versions compare number by number. Bounded: every pair of
// versions whose parts are in PARTS (9, 10 and 11 catch text comparison).
test("every pair of versions compares number by number", () => {
  const PARTS = [0, 1, 2, 9, 10, 11];
  const all = PARTS.flatMap((a) => PARTS.flatMap((b) => PARTS.map((c) => [a, b, c])));
  const rank = ([a, b, c]) => a * 10000 + b * 100 + c;
  for (const x of all) {
    for (const y of all) {
      assert.equal(isNewer(x.join("."), y.join(".")), rank(x) > rank(y), `${x.join(".")} vs ${y.join(".")}`);
    }
  }
  for (const odd of ["", "1.0", "v2.0.0", "2.0.0-beta.1", undefined]) assert.equal(isNewer(odd, "0.0.1"), false);
});

// Rule: while an update runs, the installer's quit request never closes the app
// during a dictation or call recording; the app quits once nothing is being
// recorded, and not at all if the update gives up first. Bounded: every order of
// busy/idle over 7 moments, with the update giving up at each moment or never.
test("the quit waits for recording to end, in every order of events up to 7 moments", () => {
  const MOMENTS = 7;
  for (let busyBits = 0; busyBits < 2 ** MOMENTS; busyBits++) {
    for (let gaveUpAt = 1; gaveUpAt <= MOMENTS; gaveUpAt++) {
      let now = 0;
      let queued = null;
      const quits = [];
      const isBusy = () => Boolean(busyBits & (1 << now));
      const isUpdating = () => now < gaveUpAt;
      const requestQuit = createQuitGate({ isUpdating, isBusy, quit: () => quits.push(now), setTimer: (fn) => { queued = fn; } });
      requestQuit();
      for (now = 1; now < MOMENTS && queued; now++) {
        const poll = queued;
        queued = null;
        poll();
      }
      let expected = null;
      for (let m = 0; m < MOMENTS; m++) {
        if (m >= gaveUpAt) break;
        if (!(busyBits & (1 << m))) { expected = m; break; }
      }
      assert.deepEqual(quits, expected === null ? [] : [expected], `busy=${busyBits.toString(2)} gaveUpAt=${gaveUpAt}`);
    }
  }
});

test("a copy reopened by hand during an update also waits for its recording to end", () => {
  let busy = true;
  let queued = null;
  let quits = 0;
  createQuitGate({ isUpdating: () => false, isBusy: () => busy, quit: () => quits++, setTimer: (fn) => { queued = fn; } })();
  assert.equal(quits, 0);
  busy = false;
  queued();
  assert.equal(quits, 1);
});
