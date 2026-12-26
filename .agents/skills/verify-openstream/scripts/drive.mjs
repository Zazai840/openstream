#!/usr/bin/env node
// Starts OpenStream from this checkout with its own empty data and uses it the
// way a person does. Commands and what each proves: ../SKILL.md.
import { execFileSync, spawn } from "node:child_process";
import { createRequire } from "node:module";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../../../..");
const require = createRequire(import.meta.url);
const { words, wordErrors } = require(path.join(ROOT, "scripts/transcription-eval/wer.js"));
const { SUMMARY_MODEL } = require(path.join(ROOT, "electron/modelStore.js"));

const DIR = path.resolve(process.env.OPENSTREAM_CHECK_DIR ?? path.join(os.tmpdir(), "openstream-check"));
const DATA = path.join(DIR, "data");
const WORK = path.join(DIR, "work");
const PROOF = path.join(DIR, "proof");
const STATE = path.join(DIR, "state.json");
const LOG = path.join(PROOF, "app.log");
const MIC = path.join(WORK, "mic.wav");
const CALL = path.join(WORK, "call.json");
const MAC = path.join(WORK, "mac");
const CLIPS = path.join(ROOT, "test-data/librispeech");
const LONG_CLIP = "422-122949-0019";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mac = (...args) => execFileSync(MAC, args.map(String), { encoding: "utf8", stdio: "pipe" }).trim();
const state = () => JSON.parse(fs.readFileSync(STATE, "utf8"));
const saveState = (fields) => fs.writeFileSync(STATE, JSON.stringify({ ...state(), ...fields }));
const clipFile = (id) => path.join(CLIPS, `${id}.wav`);
const clipText = (id) => require(path.join(CLIPS, "manifest.json")).clips.find((clip) => clip.id === id).text;
const clipMs = (file) => (fs.statSync(file).size - 44) / 32;

async function until(what, check, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(`gave up after ${timeoutMs / 1000}s waiting for ${what}`);
    await sleep(50);
  }
}

function note(line) {
  console.log(line);
  fs.appendFileSync(path.join(PROOF, "results.txt"), `${line}\n`);
}
const pass = (message) => note(`PASS ${message}`);

// One word in five may be misheard; the clips are not this check's subject.
function assertHeard(id, text) {
  const { errors, referenceWords } = wordErrors(clipText(id), text);
  assert(errors <= Math.max(1, referenceWords * 0.2), `${errors} of ${referenceWords} words wrong: "${text}"`);
  return `${referenceWords - errors}/${referenceWords} words`;
}

function silence(file, ms) {
  const wav = fs.readFileSync(clipFile(LONG_CLIP)).subarray(0, 44);
  const bytes = Math.round(ms * 32);
  const out = Buffer.concat([wav, Buffer.alloc(bytes)]);
  out.writeUInt32LE(36 + bytes, 4);
  out.writeUInt32LE(bytes, 40);
  fs.writeFileSync(file, out);
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

// What is on screen for one window, never the whole screen.
function photograph(file, pid, ...kind) {
  execFileSync("screencapture", ["-x", "-o", `-l${mac("window", pid, ...kind)}`, path.join(PROOF, file)]);
}

function pids(...args) {
  try {
    return execFileSync("pgrep", args, { encoding: "utf8" }).trim().split("\n").map(Number);
  } catch {
    return [];
  }
}

// A page of the running app over the Chrome DevTools protocol.
async function page(name) {
  const port = fs.readFileSync(path.join(DATA, "DevToolsActivePort"), "utf8").split("\n")[0];
  const target = await until(`the ${name} page`, async () =>
    (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()).find((entry) => entry.url.endsWith(`/${name}.html`)),
  );
  const socket = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.onopen = resolve;
    socket.onerror = () => reject(new Error(`could not connect to the ${name} page`));
  });
  const waiting = new Map();
  let nextId = 1;
  socket.onmessage = ({ data }) => {
    const { id, result, error } = JSON.parse(data);
    const entry = waiting.get(id);
    waiting.delete(id);
    if (error) entry?.reject(new Error(error.message));
    else entry?.resolve(result);
  };
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      waiting.set(nextId, { resolve, reject });
      socket.send(JSON.stringify({ id: nextId++, method, params }));
    });
  const run = async (expression) => {
    const { result, exceptionDetails } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  };
  const button = (label) =>
    `[...document.querySelectorAll("button")].find((b) => b.offsetParent && !b.disabled && (b.getAttribute("aria-label") ?? b.innerText).trim().startsWith(${JSON.stringify(label)}))`;
  return {
    send,
    run,
    text: () => run("document.body.innerText"),
    click: async (label) => {
      await until(`the "${label}" button`, () => run(`Boolean(${button(label)})`));
      await run(`${button(label)}.click()`);
    },
    type: async (label, text) => {
      await run(`document.querySelector('[aria-label="${label}"]').focus()`);
      await send("Input.insertText", { text });
    },
    screenshot: async (file) => {
      const { data } = await send("Page.captureScreenshot", { format: "png" });
      fs.writeFileSync(path.join(PROOF, file), Buffer.from(data, "base64"));
    },
    close: () => socket.close(),
  };
}

async function health() {
  const { pid } = state();
  assert(alive(pid), "the app is not running");
  const window = await page("index");
  const report = await window.run("window.openstream.app.getHealth()");
  window.close();
  const helpers = pids("-lP", String(pid)).length ? execFileSync("pgrep", ["-lP", String(pid)], { encoding: "utf8" }) : "";
  return {
    ...report,
    hotkeyHelper: helpers.includes("hotkey-helper"),
    ready:
      report.transcriptionModel === "ready" &&
      report.rewriteModel === "ready" &&
      report.permissions.accessibility === "granted" &&
      report.permissions.inputMonitoring === "granted" &&
      helpers.includes("hotkey-helper"),
  };
}

async function start() {
  assert(!fs.existsSync(STATE), `${DIR} already holds a run; stop it first`);
  assert.equal(pids("-f", "OpenStream.app/Contents/MacOS/OpenStream").length, 0, "quit the installed OpenStream first: one key press would reach both");
  assert(fs.existsSync(path.join(ROOT, "dist/index.html")), "run npm run build first");
  execFileSync(process.execPath, [path.join(ROOT, "scripts/doctor.mjs")], { stdio: "inherit" });
  for (const dir of [DATA, WORK, PROOF]) fs.mkdirSync(dir, { recursive: true });
  execFileSync("swiftc", [path.join(HERE, "mac.swift"), "-o", MAC]);
  // Silent except during a dictation, so a stray Option press types nothing.
  silence(MIC, 1000);

  const env = { ...process.env, NODE_ENV: "production", OPENSTREAM_CHECK_CALL: CALL };
  delete env.ELECTRON_RUN_AS_NODE;
  const log = fs.openSync(LOG, "w");
  const app = spawn(
    require(path.join(ROOT, "node_modules/electron")),
    [
      "-r", path.join(HERE, "call-standin.cjs"),
      `--user-data-dir=${DATA}`,
      "--remote-debugging-port=0",
      // The sandboxed audio service cannot open the stand-in microphone's file.
      "--no-sandbox",
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-audio-capture=${MIC}%noloop`,
      ROOT,
    ],
    { cwd: ROOT, env, detached: true, stdio: ["ignore", log, log] },
  );
  fs.writeFileSync(STATE, JSON.stringify({ pid: app.pid }));
  app.unref();

  await until("the app's window", () => fs.existsSync(path.join(DATA, "DevToolsActivePort")));
  // Generous: with no cached speech model the first start downloads about 470 MB.
  await until("the app to be ready", async () => (await health()).ready, 10 * 60 * 1000);
  const window = await page("index");
  await window.screenshot("start.png");
  window.close();
  pass(`start: ready with empty data, app pid ${app.pid}`);
}

// Plays a clip into the stand-in microphone while Option is really held, and
// returns what landed. It types into a TextEdit of its own, beside any the person
// has open; when that quits, macOS returns to the app they were in.
async function dictateInto(id, name) {
  const doc = path.join(WORK, `${name}.txt`);
  fs.writeFileSync(doc, "");
  await until("a pause in the person's typing", () => Number(mac("idle")) > 3, 60000);
  const before = pids("-x", "TextEdit");
  execFileSync("open", ["-n", "-a", "TextEdit", doc, "--args", "-ApplePersistenceIgnoreState", "YES"]);
  const textEdit = await until("TextEdit", () => pids("-x", "TextEdit").find((pid) => !before.includes(pid)));
  saveState({ textEdit });
  const overlay = await page("overlay");
  const capture = await page("captureWindow");
  try {
    // A person presses once the cursor is there. Pressing while TextEdit is still
    // launching makes the app name the previous app and hold the text.
    await until("the cursor in TextEdit", () => {
      try {
        return Number(mac("front")) === textEdit && mac("text", textEdit) === "";
      } catch {
        return false;
      }
    });
    await sleep(500);
    assert.equal(await capture.run("activeStream === null"), true, "the microphone is open before the key is pressed");
    const logStart = fs.statSync(LOG).size;
    const newLog = () => fs.readFileSync(LOG, "utf8").slice(logStart);
    fs.copyFileSync(clipFile(id), MIC);
    const hold = spawn(MAC, ["hold-option", String(textEdit), String(Math.round(clipMs(MIC) + 400))], { stdio: "inherit" });
    const released = new Promise((resolve, reject) =>
      hold.on("exit", (code) => (code === 0 ? resolve() : reject(new Error("the key press was refused")))),
    );
    await Promise.race([released, until("the recording pill", () => overlay.run('document.body.dataset.state === "recording"'))]);
    await sleep(700);
    photograph(`${name}-recording.png`, state().pid, "overlay");
    await released;
    const outcome = await until("an outcome", () => /\[dictation\] outcome: (.+)/.exec(newLog())?.[1], 30000);
    assert.equal(outcome, "delivered");
    await until("the landed tick", () => overlay.run('document.body.dataset.state === "landed"'));
    await sleep(300);
    photograph(`${name}-landed.png`, state().pid, "overlay");
    const landed = mac("text", textEdit);
    photograph(`${name}-textedit.png`, textEdit);
    assert.equal(await capture.run("activeStream === null"), true, "the microphone is still open after the dictation");
    fs.writeFileSync(path.join(PROOF, `${name}.txt`), landed);
    const latency = await until("the timing line", () => /release-to-insertion: ([\d.]+ms)/.exec(newLog())?.[1]);
    const app = /context\.bundleId: "(.+)"/.exec(newLog())?.[1];
    return { landed, latency, app };
  } finally {
    silence(MIC, 1000);
    overlay.close();
    capture.close();
    process.kill(textEdit);
  }
}

async function dictation() {
  const id = "84-121123-0027";
  // The first dictation after a launch has a known fault of its own, which only a
  // dictation clears, so it is judged apart from the rest.
  if (!state().firstDone) {
    const first = await dictateInto(id, "first-dictation");
    saveState({ firstDone: true });
    pass(`first dictation after launch: typed into TextEdit, ${assertHeard(id, first.landed)}, ${first.latency} after release`);
    if (first.app !== "com.apple.TextEdit") note(`KNOWN FAULT first dictation after launch: filed under ${first.app}, not TextEdit`);
  }
  const { landed, latency, app } = await dictateInto(id, "dictation");
  const heard = assertHeard(id, landed);
  assert.equal(app, "com.apple.TextEdit", "the dictation was filed under the wrong app");
  assert(parseFloat(latency) < 1000, `${latency} from release to text, over one second`);
  saveState({ dictated: landed.trim() });
  pass(`dictation: "${landed.trim()}" typed once into TextEdit, ${heard}, ${latency} after release, microphone closed`);
}

async function call(kind) {
  assert(["silent", "two-sided"].includes(kind), "usage: call silent|two-sided");
  const mine = kind === "silent" ? LONG_CLIP : "84-121123-0027";
  const theirs = path.join(WORK, "other-side.wav");
  if (kind === "silent") silence(theirs, clipMs(clipFile(mine)));
  else fs.copyFileSync(clipFile(LONG_CLIP), theirs);

  const overlay = await page("overlay");
  const window = await page("index");
  const calls = () => window.run("window.openstream.calls.get()");
  const known = (await calls()).map((entry) => entry.id);
  fs.writeFileSync(CALL, JSON.stringify({ bundleId: "us.zoom.xos", name: "zoom.us", mic: clipFile(mine), app: theirs }));
  await until("the call prompt", () => overlay.run('document.body.dataset.state === "call-prompt"'));
  await sleep(300);
  photograph(`call-${kind}-prompt.png`, state().pid, "overlay");
  assert.equal((await calls()).length, known.length, "something was recorded before Transcribe was pressed");
  await overlay.click("Transcribe");
  await until("the recording pill", () => overlay.run('document.body.dataset.state === "call-recording"'));
  await sleep(1000);
  await overlay.click("Stop");

  const mineNow = async () => (await calls()).find((entry) => !known.includes(entry.id));
  const done = await until("the transcript", async () => {
    const entry = await mineNow();
    assert(!(entry?.status === "failed" && entry.failedAt === "transcribing"), `the transcript failed: ${entry?.error}`);
    return entry?.audioDeleted && entry;
  }, 5 * 60 * 1000);
  const said = (speaker) => done.turns.filter((turn) => (turn.speaker === "You") === (speaker === "You")).map((turn) => turn.text).join(" ");
  let summary = `, ${assertHeard(mine, said("You"))} of your side`;
  if (kind === "silent") assert.equal(said("them"), "", "the silent side was given words");
  else summary += `, ${assertHeard(LONG_CLIP, said("them"))} of the other side`;
  const folder = path.join(DATA, "calls", done.id);
  assert.deepEqual(fs.readdirSync(folder), ["call.json"], "the call audio was kept");

  // Without its model on disk the app starts a 2.5 GB download here, and the
  // next call waits behind it.
  const canSummarise = fs.existsSync(path.join(ROOT, "resources/models", SUMMARY_MODEL.file));
  if (canSummarise) {
    const ended = await until("the summary", async () => {
      const entry = await mineNow();
      return ["ready", "failed"].includes(entry.status) && entry;
    }, 5 * 60 * 1000);
    assert.equal(ended.status, "ready", ended.error);
    assert(ended.summary?.overview, "the summary is empty");
  }
  await window.click("Calls");
  // An earlier call may still be open there.
  if ((await window.text()).includes("← All calls")) await window.click("← All calls");
  await window.click("zoom.us");
  await until("the transcript on the Calls page", async () => words(await window.text()).join(" ").includes(words(done.turns[0].text).slice(0, 4).join(" ")));
  await window.run("[...document.querySelectorAll('h2')].at(-1).scrollIntoView()");
  await window.screenshot(`call-${kind}.png`);
  fs.copyFileSync(path.join(folder, "call.json"), path.join(PROOF, `call-${kind}.json`));
  overlay.close();
  window.close();
  pass(`call ${kind}: transcript shown${summary}, audio deleted, summary ${canSummarise ? "written" : "NOT CHECKED (model not on disk)"}`);
}

async function files() {
  const id = "174-50561-0017";
  const audio = path.join(WORK, "voice-memo.wav");
  const broken = path.join(WORK, "not-audio.wav");
  fs.copyFileSync(clipFile(id), audio);
  fs.writeFileSync(broken, "this is not audio");
  const window = await page("index");
  await window.click("Files");
  const data = { items: [], files: [broken, audio], dragOperationsMask: 1 };
  for (const type of ["dragEnter", "dragOver", "drop"]) await window.send("Input.dispatchDragEvent", { type, x: 600, y: 300, data });
  const jobs = await until("both files to finish", async () => {
    const queue = await window.run("window.openstream.fileTranscription.getQueue()");
    return queue.length === 2 && queue.every((job) => ["done", "failed"].includes(job.status)) && queue;
  }, 60000);
  assert.deepEqual(jobs.map((job) => job.status), ["failed", "done"]);
  const heard = assertHeard(id, jobs[1].text);
  await window.click("Save");
  const saved = path.join(WORK, "voice-memo.txt");
  await until("the saved transcript", () => fs.existsSync(saved));
  assert.equal(fs.readFileSync(saved, "utf8"), jobs[1].text);
  await until("the saved note", async () => (await window.text()).includes("Saved to"));
  await window.screenshot("files.png");
  window.close();
  pass(`files: dropped audio transcribed (${heard}) and saved beside the file; a broken file failed without stopping the queue`);
}

async function history() {
  const { dictated } = state();
  assert(dictated, "run dictation first");
  const window = await page("index");
  await window.click("History");
  const newest = () => window.run("document.querySelector('.history-row')?.innerText ?? ''");
  await until("the dictation in History", async () => (await newest()).includes(dictated));
  await until("the newest dictation to name TextEdit", async () => (await newest()).includes("TextEdit"), 5000);
  await window.screenshot("history.png");
  const count = (await window.run("window.openstream.recordingHistory.get()")).length;
  await window.click("Remove from history");
  await until("the row to go", async () => (await window.run("window.openstream.recordingHistory.get()")).length === count - 1);
  window.close();
  saveState({ dictated: null });
  pass("history: the dictation was listed with TextEdit, then removed");
}

async function corrections() {
  const id = "251-137823-0024";
  const window = await page("index");
  await window.click("Settings");
  // Groups are collapsed, one open at a time; clicking an open one would close it.
  if (!(await window.run("Boolean(document.querySelector('.correction-list'))"))) await window.click("Text");
  await until("the corrections table", () => window.run("Boolean(document.querySelector('.correction-list'))"));
  await window.type("Word or phrase as transcribed", "Tom");
  await window.type("What it should be written as", "Thomasina");
  await window.run(`document.querySelector('[aria-label="What it should be written as"]').parentElement.querySelector("button").click()`);
  await until("the saved correction", () => window.run("Boolean(document.querySelector('.correction-row'))"));
  await window.run("document.querySelector('.correction-row').scrollIntoView({ block: 'center' })");
  await window.screenshot("corrections.png");
  const { landed } = await dictateInto(id, "corrections");
  assert.match(landed, /\bThomasina\b/);
  assert.doesNotMatch(landed, /\bTom\b/);
  await window.click("Remove correction for Tom");
  await until("the correction to go", () => window.run("!document.querySelector('.correction-row')"));
  window.close();
  pass(`corrections: "Tom" was typed as "Thomasina": "${landed.trim()}"`);
}

async function stop() {
  const { pid, textEdit } = state();
  const helpers = pids("-P", String(pid));
  if (textEdit && pids("-x", "TextEdit").includes(textEdit)) process.kill(textEdit);
  if (alive(pid)) process.kill(pid, "SIGTERM");
  await until("the app and its helpers to quit", () => ![pid, ...helpers].some(alive), 20000);
  for (const target of [DATA, WORK, STATE]) fs.rmSync(target, { recursive: true, force: true });
  pass(`stop: app and ${helpers.length} helpers gone, data deleted, proof kept in ${PROOF}`);
}

const commands = {
  start,
  health: async () => {
    const report = await health();
    console.log(JSON.stringify(report, null, 2));
    if (!report.ready) process.exitCode = 1;
  },
  dictation,
  call,
  files,
  history,
  corrections,
  stop,
};
const [command, ...args] = process.argv.slice(2);
if (!commands[command]) {
  console.error(`usage: drive.mjs ${Object.keys(commands).join("|")}`);
  process.exit(2);
}
try {
  await commands[command](...args);
} catch (error) {
  console.error(`FAIL ${process.argv.slice(2).join(" ")}: ${error.message}`);
  if (fs.existsSync(PROOF)) fs.appendFileSync(path.join(PROOF, "results.txt"), `FAIL ${process.argv.slice(2).join(" ")}: ${error.message}\n`);
  process.exitCode = 1;
}
// A failed check leaves its connection to the app open, which would keep this process waiting.
process.exit();
