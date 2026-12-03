const { execFile } = require("child_process");
const path = require("path");
const { resourcesRoot } = require("./paths");

const BIN_PATH = path.join(resourcesRoot(), "bin", "accessibility-helper");
const PROBE_TIMEOUT_MS = 3000;

// Asks macOS for Accessibility and Input Monitoring through a throwaway
// process. The resident accessibility-helper must not answer: it checks
// Accessibility from a per-process cache that only clears when a system
// notice reaches its main run loop, and that thread is parked in readLine(),
// so a grant made after launch never shows up there. A new process has no
// cache. macOS attributes both grants to this app either way.
function createPermissionProbe({ run = execFile, binPath = BIN_PATH, timeoutMs = PROBE_TIMEOUT_MS } = {}) {
  function exec(args) {
    return new Promise((resolve, reject) => {
      run(binPath, args, { timeout: timeoutMs }, (error, stdout) => {
        if (error) reject(error);
        else resolve(String(stdout));
      });
    });
  }

  // Resolves null when the probe can't answer; the caller treats that as
  // "can't confirm", which is itself blocking.
  async function check() {
    let parsed;
    try {
      parsed = JSON.parse(await exec(["--check"]));
    } catch {
      return null;
    }
    if (!parsed || typeof parsed.accessibility !== "boolean") return null;
    return {
      accessibility: parsed.accessibility,
      inputMonitoring: typeof parsed.inputMonitoring === "string" ? parsed.inputMonitoring : "unknown",
    };
  }

  // Raises the macOS prompt for one grant. Only ever called from the
  // onboarding window's Allow button - never at launch.
  async function request(key) {
    if (key !== "accessibility" && key !== "inputMonitoring") throw new Error(`cannot request ${key}`);
    await exec(["--request", key]);
  }

  return { check, request };
}

module.exports = { createPermissionProbe };
