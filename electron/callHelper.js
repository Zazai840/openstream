const { spawn } = require("child_process");
const readline = require("readline");
const path = require("path");
const { resourcesRoot } = require("./paths");

const BIN_PATH = path.join(resourcesRoot(), "bin", "call-helper");
const RESTART_DELAY_MS = 1000;
// Starting a recording opens the mic and a process tap, which can take a moment.
const REQUEST_TIMEOUT_MS = 8000;

// Client for the Swift call-helper: forwards its call-started, call-ended and
// recording-stopped events and sends it detect / record / stop commands. See
// native/call-helper/Sources/call-helper/main.swift for the protocol.
function createCallHelper({
  spawnProcess = spawn,
  restartDelayMs = RESTART_DELAY_MS,
  requestTimeoutMs = REQUEST_TIMEOUT_MS,
  setRequestTimer = setTimeout,
  clearRequestTimer = clearTimeout,
  setRestartTimer = setTimeout,
  clearRestartTimer = clearTimeout,
  stderr = process.stderr,
} = {}) {
  let child = null;
  let stopping = false;
  let restartTimer = null;
  let nextId = 1;
  let supported = null;
  let detecting = false;
  // The files of the recording this helper process is making, kept so an
  // exit mid-recording can still say what was being written.
  let recording = null;
  const pending = new Map();
  const listeners = { callStarted: new Set(), callEnded: new Set(), recordingStopped: new Set() };

  function emit(kind, payload) {
    for (const listener of listeners[kind]) listener(payload);
  }

  function settle(id, message, error) {
    const entry = pending.get(id);
    if (!entry) return;
    clearRequestTimer(entry.timer);
    pending.delete(id);
    if (error) entry.reject(error);
    else entry.resolve(message);
  }

  function send(message) {
    child.stdin.write(`${JSON.stringify(message)}\n`);
  }

  function handleLine(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!message || typeof message !== "object") return;
    if (typeof message.id === "string") {
      settle(message.id, message, null);
      return;
    }
    if (message.event === "ready") {
      supported = message.supported === true;
      // A restarted helper has forgotten whether it should be watching.
      if (supported && detecting) send({ cmd: "detect", enabled: true });
    } else if (message.event === "call-started" && typeof message.bundleId === "string") {
      emit("callStarted", { bundleId: message.bundleId, name: typeof message.name === "string" ? message.name : message.bundleId });
    } else if (message.event === "call-ended") {
      emit("callEnded");
    } else if (message.event === "recording-stopped") {
      recording = null;
      emit("recordingStopped", {
        reason: message.reason,
        micPath: message.micPath,
        appPath: typeof message.appPath === "string" ? message.appPath : null,
        micSeconds: message.micSeconds,
        appSeconds: message.appSeconds,
      });
    }
  }

  function handleFailure(failedChild, detail) {
    if (child !== failedChild) return;
    child = null;
    for (const id of Array.from(pending.keys())) {
      settle(id, null, new Error("call-helper exited before replying"));
    }
    // The restarted helper has no session, so without this the coordinator
    // would wait for a stop that can never come.
    if (recording) {
      const lost = recording;
      recording = null;
      emit("recordingStopped", { reason: "helper-exited", ...lost });
    }
    if (stopping) return;
    stderr.write(`[call-helper] ${detail}, restarting in ${restartDelayMs}ms\n`);
    restartTimer = setRestartTimer(() => {
      restartTimer = null;
      start();
    }, restartDelayMs);
  }

  function start() {
    if (child) return;
    stopping = false;
    let spawnedChild = null;
    // A missing binary arrives as an "error" event with no "exit" after it; a
    // damaged one makes spawn throw.
    try {
      spawnedChild = spawnProcess(BIN_PATH);
      child = spawnedChild;
      spawnedChild.on("error", (error) => handleFailure(spawnedChild, `failed to start (${error.message})`));
      spawnedChild.on("exit", (code) => handleFailure(spawnedChild, `exited unexpectedly (code ${code})`));
      // A write to a dying helper fails here first; its "exit" does the cleanup.
      spawnedChild.stdin.on("error", () => {});

      readline.createInterface({ input: spawnedChild.stdout }).on("line", handleLine);
      spawnedChild.stderr.on("data", (data) => stderr.write(`[call-helper] ${data}`));
    } catch (error) {
      handleFailure(spawnedChild, `failed to start (${error.message})`);
    }
  }

  function stop() {
    stopping = true;
    if (restartTimer) {
      clearRestartTimer(restartTimer);
      restartTimer = null;
    }
    for (const id of Array.from(pending.keys())) {
      settle(id, null, new Error("call-helper stopped before replying"));
    }
    if (child) {
      const runningChild = child;
      child = null;
      // Closing stdin, not killing, lets the helper finish any recording file.
      runningChild.stdin.end();
    }
  }

  function setDetecting(enabled) {
    detecting = enabled === true;
    if (child && supported) send({ cmd: "detect", enabled: detecting });
  }

  function request(cmd, payload = {}) {
    return new Promise((resolve, reject) => {
      if (!child) {
        reject(new Error("call-helper is not running"));
        return;
      }
      const id = String(nextId++);
      const timer = setRequestTimer(() => {
        settle(id, null, new Error(`call-helper ${cmd} request timed out after ${requestTimeoutMs}ms`));
      }, requestTimeoutMs);
      pending.set(id, { resolve, reject, timer });
      send({ id, cmd, ...payload });
    });
  }

  // Resolves { appTrack, warning? }: appTrack false means only the mic is
  // being recorded.
  async function startRecording({ dir, bundleId }) {
    const reply = await request("record", { dir, bundleId });
    if (reply.status !== "ok") throw new Error(`call-helper could not record${reply.reason ? `: ${reply.reason}` : ""}`);
    recording = {
      micPath: path.join(dir, "mic.wav"),
      appPath: reply.appTrack === true ? path.join(dir, "app.wav") : null,
      micSeconds: null,
      appSeconds: null,
    };
    return { appTrack: reply.appTrack === true, warning: typeof reply.warning === "string" ? reply.warning : null };
  }

  async function stopRecording() {
    await request("stop");
  }

  function subscribe(kind) {
    return (listener) => {
      listeners[kind].add(listener);
      return () => listeners[kind].delete(listener);
    };
  }

  return {
    start,
    stop,
    setDetecting,
    startRecording,
    stopRecording,
    onCallStarted: subscribe("callStarted"),
    onCallEnded: subscribe("callEnded"),
    onRecordingStopped: subscribe("recordingStopped"),
  };
}

module.exports = {
  ...createCallHelper(),
  createCallHelper,
};
