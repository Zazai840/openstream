const { execFile } = require("child_process");
const path = require("path");
const { resourcesRoot } = require("./paths");

const BIN_PATH = path.join(resourcesRoot(), "bin", "call-helper");
const PROBE_TIMEOUT_MS = 3000;
// The macOS prompt waits for the user; the helper gives up after 60 seconds.
const REQUEST_TIMEOUT_MS = 65_000;

// System Audio Recording (the grant a process tap of another app's sound
// needs) has no public status API, so the call helper reads it from a
// throwaway process, the same way permissionProbe.js reads the other grants.
function createSystemAudioProbe({ run = execFile, binPath = BIN_PATH } = {}) {
  function exec(args, timeout) {
    return new Promise((resolve, reject) => {
      run(binPath, args, { timeout }, (error, stdout) => {
        if (error) reject(error);
        else resolve(String(stdout));
      });
    });
  }

  async function read(args, timeout) {
    try {
      const parsed = JSON.parse(await exec(args, timeout));
      return ["granted", "denied", "unknown", "unsupported"].includes(parsed?.systemAudio) ? parsed.systemAudio : "unknown";
    } catch {
      return "unknown";
    }
  }

  return {
    check: () => read(["--check"], PROBE_TIMEOUT_MS),
    // Only ever from the onboarding window's Allow button.
    request: () => read(["--request", "systemAudio"], REQUEST_TIMEOUT_MS),
  };
}

module.exports = { createSystemAudioProbe };
