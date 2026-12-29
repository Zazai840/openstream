const { spawn } = require("child_process");
const readline = require("readline");
const path = require("path");
const { resourcesRoot } = require("./paths");

// Transcription model server (#204): the native/transcription-helper Swift
// process running Parakeet TDT 0.6b v3 as CoreML on the Neural Engine, via
// FluidAudio. Resident for the app's life, one transcript per WAV. This is
// the only transcription path - the earlier whisper.cpp one was removed in
// #326.
//
// The wire protocol is newline-delimited JSON, matching accessibilityHelper.js:
// a {"event":"ready"} line once the model is loaded, then id-tagged
// request/reply pairs.

const { CRASH_LOOP_THRESHOLD } = require("./modelSupervisor");
const { DEFAULT_MODEL_ID, isModelId } = require("./modelCatalog");

const BIN_PATH = path.join(resourcesRoot(), "bin", "transcription-helper");
const RESTART_DELAY_MS = 1000;
// #254: matches modelSupervisor - this many fast failures in a row means
// the helper is crash-looping, not hitting a blip.
const FAILURE_WINDOW_MS = 12000;

// Parakeet on the ANE is well under a second on a short clip once warm, but
// the first call after launch pays a Metal/ANE warm-up and a long dictation
// is chunked, so the ceiling is generous. A dictation that genuinely takes
// this long is a failure worth surfacing, not worth waiting on.
const REQUEST_TIMEOUT_MS = 30000;

// #253: a dropped file can be an hour-long meeting recording - a different
// budget entirely from a live dictation. Generous rather than tuned: the
// point is "don't time out a real job", not a tight ceiling.
const FILE_REQUEST_TIMEOUT_MS = 30 * 60 * 1000;

// The boost cost grows with the list, so it is capped; vocabulary comes
// frequency-ranked, so the cut drops the rarest terms.
const MAX_BOOST_TERMS = 150;

// The scanned vocabulary is mostly ordinary words ("the", "model",
// "dictation"): listing them let the boost overwrite correct words, since the
// model already spells those well. Only identifiers shaped like code
// (keyCode, PostgreSQL, snake_case, utf8) are worth boosting. The user's own
// correction names are kept whatever their shape.
function isCodeShaped(term) {
  return /[a-z][A-Z]|[A-Z]{2,}|[0-9_.-]/.test(term);
}

function namesList(prompt, names) {
  const fromPrompt = typeof prompt === "string" ? prompt.split(", ").filter(isCodeShaped) : [];
  const seen = new Set();
  const terms = [];
  for (const raw of [...(Array.isArray(names) ? names : []), ...fromPrompt]) {
    const term = typeof raw === "string" ? raw.trim() : "";
    if (term && !seen.has(term.toLowerCase())) {
      seen.add(term.toLowerCase());
      terms.push(term);
    }
  }
  return terms.slice(0, MAX_BOOST_TERMS);
}

function createTranscriptionHelper({
  modelId = DEFAULT_MODEL_ID,
  spawnProcess = spawn,
  restartDelayMs = RESTART_DELAY_MS,
  requestTimeoutMs = REQUEST_TIMEOUT_MS,
  fileRequestTimeoutMs = FILE_REQUEST_TIMEOUT_MS,
  setRequestTimer = setTimeout,
  clearRequestTimer = clearTimeout,
  setRestartTimer = setTimeout,
  clearRestartTimer = clearTimeout,
  stderr = process.stderr,
  now = () => Date.now(),
  crashLoopThreshold = CRASH_LOOP_THRESHOLD,
  failureWindowMs = FAILURE_WINDOW_MS,
} = {}) {
  let child = null;
  let currentModelId = isModelId(modelId) ? modelId : DEFAULT_MODEL_ID;
  let stopping = false;
  let restartTimer = null;
  let nextId = 1;
  const pending = new Map();
  // #421: transcription-helper is a blocking read-one/reply-one loop on the
  // Swift side - it can never run a live dictation and a file
  // transcription at once. Tracked here, not just left to Swift's own
  // ordering, so a "transcribe" arriving while this is set can fail fast
  // instead of being written to stdin and left to spuriously time out.
  let activeFileRequestId = null;

  // #254: crash-loop tracking, so the app can show the model as failed
  // rather than silently retrying forever.
  let consecutiveFailures = 0;
  let lastStartAt = 0;
  const statusListeners = new Set();

  function emitStatus(value) {
    for (const listener of statusListeners) {
      try {
        listener(value);
      } catch {
        // A listener must never break the helper.
      }
    }
  }

  function onStatusChange(listener) {
    statusListeners.add(listener);
    return () => statusListeners.delete(listener);
  }

  function status() {
    if (consecutiveFailures >= crashLoopThreshold) return "failed";
    if (ready) return "running";
    return "starting";
  }

  let ready = false;
  let readyResolve;
  let readyPromise = new Promise((resolve) => {
    readyResolve = resolve;
  });

  function resetReadyGate() {
    ready = false;
    readyPromise = new Promise((resolve) => {
      readyResolve = resolve;
    });
  }

  function markReady() {
    ready = true;
    // A clean ready signal ends any crash loop.
    if (consecutiveFailures > 0) {
      consecutiveFailures = 0;
      emitStatus("running");
    }
    readyResolve();
  }

  function settle(id, message, error) {
    const entry = pending.get(id);
    if (!entry) return;
    clearRequestTimer(entry.timer);
    pending.delete(id);
    if (id === activeFileRequestId) activeFileRequestId = null;
    if (error) entry.reject(error);
    else entry.resolve(message);
  }

  function handleLine(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      return;
    }
    if (!message || typeof message !== "object") return;

    if (message.event === "ready") {
      markReady();
      return;
    }
    if (message.event === "error") {
      // The model could not load. The supervisor will restart the process,
      // which retries the download/load; until then whenReady() stays
      // pending and the health probe reports "starting".
      stderr.write(
        `[transcription-helper] model load failed${message.message ? `: ${message.message}` : ""}\n`,
      );
      return;
    }
    if (typeof message.id !== "string") return;
    settle(message.id, message, null);
  }

  function handleFailure(failedChild, detail) {
    if (child !== failedChild) return;
    child = null;
    resetReadyGate();
    for (const id of Array.from(pending.keys())) {
      settle(id, null, new Error("transcription-helper exited before replying"));
    }
    if (stopping) return;
    consecutiveFailures = now() - lastStartAt < failureWindowMs ? consecutiveFailures + 1 : 1;
    stderr.write(
      `[transcription-helper] ${detail}, restarting in ${restartDelayMs}ms\n`,
    );
    if (consecutiveFailures === crashLoopThreshold) emitStatus("failed");
    restartTimer = setRestartTimer(() => {
      restartTimer = null;
      start();
    }, restartDelayMs);
  }

  function start() {
    if (child) return;
    stopping = false;
    lastStartAt = now();
    let spawnedChild = null;
    // A missing binary arrives as an "error" event with no "exit" after it; a
    // damaged one makes spawn throw.
    try {
      spawnedChild = spawnProcess(BIN_PATH, ["--model", currentModelId]);
      child = spawnedChild;
      spawnedChild.on("error", (error) => handleFailure(spawnedChild, `failed to start (${error.message})`));
      spawnedChild.on("exit", (code) => handleFailure(spawnedChild, `exited unexpectedly (code ${code})`));
      // A write to a dying helper fails here first; its "exit" does the cleanup.
      spawnedChild.stdin.on("error", () => {});

      readline.createInterface({ input: spawnedChild.stdout }).on("line", handleLine);
      spawnedChild.stderr.on("data", (data) => stderr.write(`[transcription-helper] ${data}`));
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
      settle(id, null, new Error("transcription-helper stopped before replying"));
    }
    if (child) {
      const runningChild = child;
      child = null;
      runningChild.kill();
    }
    resetReadyGate();
  }

  // OPEN-6: the helper loads one model for its whole life, so a change means
  // a new process. A helper that is not running just remembers the choice for
  // its next start (the idle unloader stops it on purpose).
  function setModel(id) {
    if (!isModelId(id)) throw new Error(`unknown transcription model "${id}"`);
    if (id === currentModelId) return;
    currentModelId = id;
    if (child) restart();
  }

  function isReady() {
    return ready;
  }

  function whenReady() {
    return readyPromise;
  }

  function request(cmd, payload = {}, timeoutMs = requestTimeoutMs) {
    return new Promise((resolve, reject) => {
      if (!child) {
        reject(new Error("transcription-helper is not running"));
        return;
      }
      // #421: a file job's own budget is up to 30 minutes - queueing a live
      // dictation behind one would mean silently blowing the sub-1-second
      // dictation latency budget (CONTEXT.md) for as long as the file job
      // takes, and its own 30s timer fired anyway while still queued,
      // dropping Swift's real reply once it eventually arrived. Failing
      // fast and clearly respects the latency budget better than a long
      // silent wait; the caller decides what "try again" looks like.
      if (cmd === "transcribe" && activeFileRequestId !== null) {
        reject(new Error("transcription-helper is busy transcribing a file - try dictating again in a moment"));
        return;
      }
      const id = String(nextId++);
      if (cmd === "transcribeFile") activeFileRequestId = id;
      const timer = setRequestTimer(() => {
        settle(id, null, new Error(`transcription-helper ${cmd} request timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      pending.set(id, { resolve, reject, timer });
      child.stdin.write(`${JSON.stringify({ id, cmd, ...payload })}\n`);
    });
  }

  // Matches the transcription adapter the dictation coordinator expects.
  // `prompt` is #16's comma-separated vocabulary and `names` the written
  // side of the user's term corrections; together they become the helper's
  // names list (#322), which it spots in the audio with a CTC model and
  // swaps into the transcript where the audio supports them.
  //
  // #252: `language` is a script hint - "auto"/undefined lets the model
  // detect the content, a code biases its token filter towards that script.
  async function transcribe(wavBuffer, prompt, language, names = []) {
    const buffer = Buffer.isBuffer(wavBuffer) ? wavBuffer : Buffer.from(wavBuffer);
    const payload = { wav: buffer.toString("base64") };
    if (typeof language === "string" && language) payload.lang = language;
    const terms = namesList(prompt, names);
    if (terms.length > 0) payload.terms = terms;
    const reply = await request("transcribe", payload);
    if (reply.status !== "ok" || typeof reply.text !== "string") {
      throw new Error(
        `transcription-helper transcription failed${reply.reason ? `: ${reply.reason}` : ""}`,
      );
    }
    return reply.text.trim();
  }

  // #253: dropped-file transcription. Reads straight from disk on the Swift
  // side (see transcribeFile in main.swift) - no base64 round-trip, and a
  // far longer timeout since the file could be long.
  async function transcribeFile(filePath, language) {
    const payload = { path: filePath };
    if (typeof language === "string" && language) payload.lang = language;
    const reply = await request("transcribeFile", payload, fileRequestTimeoutMs);
    if (reply.status !== "ok" || typeof reply.text !== "string") {
      throw new Error(
        `transcription-helper file transcription failed${reply.reason ? `: ${reply.reason}` : ""}`,
      );
    }
    return reply.text.trim();
  }

  // Call transcript: two tracks of one call in, speaker-labelled turns out
  // ({speaker, start, end, text}). The Swift side works in 5-minute chunks on
  // its own task, so a dictation is served meanwhile and no busy gate is set.
  async function transcribeCall({ micPath, callPath, language }) {
    const payload = { callPath };
    if (micPath) payload.micPath = micPath;
    if (typeof language === "string" && language) payload.lang = language;
    const reply = await request("transcribeCall", payload, fileRequestTimeoutMs);
    if (reply.status !== "ok" || !Array.isArray(reply.turns)) {
      throw new Error(
        `transcription-helper call transcription failed${reply.reason ? `: ${reply.reason}` : ""}`,
      );
    }
    return { turns: reply.turns, speakers: reply.speakers };
  }

  // #254: a user-driven restart of a failed helper - clear the crash-loop
  // count so it isn't still "failed" the moment it comes back.
  function restart() {
    consecutiveFailures = 0;
    stop();
    start();
  }

  return { start, stop, restart, setModel, isReady, whenReady, status, onStatusChange, transcribe, transcribeFile, transcribeCall };
}

module.exports = {
  ...createTranscriptionHelper(),
  createTranscriptionHelper,
};
