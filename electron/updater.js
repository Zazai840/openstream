// The update prompt for builds made by install.sh: is main's version higher than
// this build's, and if so, pull the source folder and rebuild from it.
// The background check asks GitHub only and never touches the source folder: in
// Documents, Desktop or Downloads, macOS would ask for folder access mid-work.
// Nothing here may open or focus the window (AGENTS.md, issue #208).
const fs = require("fs");
const path = require("path");
const { execFile, spawn } = require("child_process");

// The one place updates come from. Pulled by URL, not by remote name: a clone's
// "origin" or "upstream" can point anywhere.
const REPO_URL = "https://github.com/Zazai840/openstream.git";
const API_URL = "https://api.github.com/repos/Zazai840/openstream";
// A ref of our own, so an update overwrites no FETCH_HEAD.
const REF = "refs/openstream/update";
const SHOWN_CHANGES = 5;

function parseVersion(version) {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version);
  return match && match.slice(1).map(Number);
}

// Anything that is not plain x.y.z is never offered.
function isNewer(candidate, current) {
  const a = parseVersion(candidate);
  const b = parseVersion(current);
  if (!a || !b) return false;
  const first = a.findIndex((part, i) => part !== b[i]);
  return first !== -1 && a[first] > b[first];
}

// install.sh writes this into the bundle. Dev runs and DMG builds have none,
// which means no update check.
function readBuildInfo(resourcesPath) {
  try {
    return JSON.parse(fs.readFileSync(path.join(resourcesPath, "build-info.json"), "utf8"));
  } catch {
    return null;
  }
}

const quoted = (text) => `'${text.replace(/'/g, `'\\''`)}'`;

function createUpdater({
  buildInfo,
  currentVersion,
  installDir,
  logPath,
  getDismissed,
  setDismissed,
  onChange = () => {},
  repoUrl = REPO_URL,
  apiUrl = API_URL,
  fetch = globalThis.fetch,
  env = process.env,
}) {
  let state = { phase: "idle" };
  let checking = false;

  function set(next) {
    if (JSON.stringify(next) === JSON.stringify(state)) return;
    state = next;
    onChange(state);
  }

  // The app starts from Finder with a bare PATH; the one that built it is the
  // one that can find node and npm again.
  function childEnv() {
    const next = { ...env, PATH: buildInfo.path, GIT_TERMINAL_PROMPT: "0" };
    delete next.NODE_ENV; // "production" would make npm ci skip the build tools
    return next;
  }

  function git(...args) {
    return new Promise((resolve, reject) => {
      execFile(
        "git",
        ["-C", buildInfo.source, ...args],
        { env: childEnv(), timeout: 60_000 },
        (error, stdout) => (error ? reject(error) : resolve(stdout.trim())),
      );
    });
  }

  async function ask(resource, accept) {
    const response = await fetch(`${apiUrl}/${resource}`, {
      headers: { Accept: accept },
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    return response.json();
  }

  // Commit subjects since this build, newest first. A build from a commit that
  // GitHub does not have still gets the prompt, without the list.
  async function changesSinceBuild() {
    try {
      const { commits } = await ask(`compare/${buildInfo.sha}...main`, "application/vnd.github+json");
      return commits
        .filter((entry) => entry.parents.length < 2)
        .map((entry) => entry.commit.message.split("\n")[0])
        .reverse();
    } catch {
      return [];
    }
  }

  async function check() {
    if (!buildInfo || checking || state.phase === "updating") return;
    checking = true;
    try {
      const { version } = await ask("contents/package.json?ref=main", "application/vnd.github.raw+json");
      const offered = isNewer(version, currentVersion) && version !== getDismissed();
      const subjects = offered ? await changesSinceBuild() : [];
      // A press of Update, or a failure waiting to be read, outranks a check.
      if (state.phase === "updating" || state.phase === "failed") return;
      if (!offered) set({ phase: "idle" });
      else set({ phase: "available", version, total: subjects.length, changes: subjects.slice(0, SHOWN_CHANGES) });
    } catch {
      // Offline or rate-limited: say nothing and try again next time.
    } finally {
      checking = false;
    }
  }

  function later() {
    if (state.phase !== "available") return;
    setDismissed(state.version);
    set({ phase: "idle" });
  }

  // Not anchored to a line start: the installer's own progress line goes to the
  // same file and has no newline until its step ends.
  function lastStep() {
    let match = null;
    try {
      for (match of fs.readFileSync(logPath, "utf8").matchAll(/### \[(\d+)\/(\d+)\] (.*)$/gm));
    } catch {
      // No log yet.
    }
    return match ? { step: Number(match[1]), steps: Number(match[2]), label: match[3] } : { step: 0, steps: 4, label: "" };
  }

  async function update() {
    if (state.phase !== "available" && state.phase !== "failed") return;
    const { version } = state;
    set({ phase: "updating", version, step: 0, steps: 4, label: "" });
    const fail = (reason, hasLog) => set({ phase: "failed", version, ...(hasLog ? lastStep() : { step: 0 }), reason, hasLog });

    if (!fs.existsSync(path.join(buildInfo.source, ".git"))) {
      return fail("The source folder is no longer where you built it.", false);
    }
    try {
      const branch = await git("rev-parse", "--abbrev-ref", "HEAD");
      if (branch !== "main") return fail(`The source folder is on the branch ${branch}, not main.`, false);
      // Untracked files stay put through a fast-forward, so they do not block it.
      if (await git("status", "--porcelain", "--untracked-files=no")) {
        return fail("The source folder has local changes.", false);
      }
      await git("fetch", "--quiet", "--no-tags", repoUrl, `+refs/heads/main:${REF}`);
      await git("merge", "--ff-only", "--quiet", REF);
    } catch {
      return fail("The source folder could not be brought up to date with main.", false);
    }

    let child;
    try {
      fs.mkdirSync(path.dirname(logPath), { recursive: true });
      fs.writeFileSync(logPath, "");
      // A file, not a pipe: the script outlives this app and must still be able to write.
      const log = fs.openSync(logPath, "a");
      child = spawn("/bin/bash", [path.join(buildInfo.source, "install.sh"), "--reopen"], {
        cwd: buildInfo.source,
        detached: true,
        stdio: ["ignore", log, log],
        env: {
          ...childEnv(),
          OPENSTREAM_INSTALL_DIR: installDir,
          OPENSTREAM_INSTALL_LOG: logPath,
          OPENSTREAM_QUIT_SIGNAL: "USR2",
          ...(buildInfo.signingDir ? { OPENSTREAM_SIGNING_DIR: buildInfo.signingDir } : {}),
        },
      });
      fs.closeSync(log);
    } catch {
      return fail("The installer could not be started.", false);
    }

    const progress = setInterval(() => set({ phase: "updating", version, ...lastStep() }), 1000);
    const finish = (ok) => {
      clearInterval(progress);
      if (ok) set({ phase: "idle" });
      else fail(null, true);
    };
    child.on("error", () => finish(false));
    child.on("exit", (code) => finish(code === 0));
    child.unref();
  }

  return {
    state: () => state,
    check,
    later,
    update,
    logPath,
    command: () =>
      buildInfo ? `cd ${quoted(buildInfo.source)} && git checkout main && git pull --ff-only ${repoUrl} main && ./install.sh` : "",
  };
}

// The installer's request to quit waits for a dictation or call recording to
// end. If the update this app started gives up meanwhile, the request is dropped,
// because nothing would reopen the app.
function createQuitGate({ isUpdating, isBusy, quit, pollMs = 500, setTimer = setTimeout }) {
  let waiting = false;
  return function requestQuit() {
    if (waiting) return;
    const ownUpdate = isUpdating();
    (function poll() {
      waiting = false;
      if (ownUpdate && !isUpdating()) return;
      if (!isBusy()) return quit();
      waiting = true;
      setTimer(poll, pollMs);
    })();
  };
}

module.exports = { createUpdater, createQuitGate, readBuildInfo, isNewer, REPO_URL };
