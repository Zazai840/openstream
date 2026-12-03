#!/usr/bin/env node
// Runs LibriSpeech clips through the real capture code and the real
// transcription helper, and reports word errors and timing.
//
//   node scripts/transcription-eval/run.js capture --out DIR [--capture-dir DIR] [--helper PATH] [--set short|long|all]
//                                              [--lead-in-ms N] [--ready-offset-ms N] [--clips-dir DIR]
//   node scripts/transcription-eval/run.js helper  --out DIR [--helper PATH]
//   node scripts/transcription-eval/run.js tail    --out DIR
//
// `capture` plays each clip through a stand-in microphone (Chromium's fake
// audio device) into electron/capture, then transcribes what capture.js
// produced and, for comparison, the clip fed to the helper whole. Short
// clips are pressed 120 ms after the first word starts and released 120 ms
// before the last one ends, the way a hurried hand does; long clips are pressed 500 ms before
// speech and released 300 ms after it. `--capture-dir` points at another
// copy of the capture files, to see how an older version behaves.
//
// `helper` checks the helper alone: the names boost with synthetic speech
// (macOS `say`), and audio too short to hold speech.
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createTranscriptionHelper } = require("../../electron/transcriptionHelper");
const { wordErrors } = require("./wer");

const ROOT = path.join(__dirname, "..", "..");
const SILENCE_MS = 1500;
const SAMPLE_RATE = 16000;

function argument(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? fallback : process.argv[index + 1];
}

const CLIPS_DIR = path.resolve(argument("clips-dir", path.join(ROOT, "test-data", "librispeech")));
const mode = process.argv[2];
const outDir = path.resolve(argument("out", path.join(os.tmpdir(), "transcription-eval")));
const helperPath = path.resolve(argument("helper", path.join(ROOT, "resources", "bin", "transcription-helper")));
const captureDir = path.resolve(argument("capture-dir", path.join(ROOT, "electron", "capture")));
const clipSet = argument("set", "all");
fs.mkdirSync(outDir, { recursive: true });

// The list the app sends on every dictation: this repository's own scanned
// vocabulary (about 80-100 identifiers) plus a few term-correction names.
async function realisticTerms() {
  const { scanRepository, buildPrompt } = require("../../electron/vocabularyScanner");
  const { terms } = await scanRepository(ROOT);
  return { prompt: buildPrompt(terms), names: ["Siobhan", "PostgreSQL", "Supabase"] };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// The helper loads its names-boost model on the first request that carries
// terms; that request is unboosted. Send one and wait for the load so later
// timings are the steady state, and time the first boosted request, which
// also builds the list's index.
async function warmBoost(helper, terms) {
  const wav = fs.readFileSync(path.join(CLIPS_DIR, "84-121123-0000.wav"));
  await helper.transcribe(wav, terms.prompt, "en", terms.names);
  await sleep(Number(argument("boost-wait-ms", "20000")));
  const startedAt = Date.now();
  await helper.transcribe(wav, terms.prompt, "en", terms.names);
  return Date.now() - startedAt;
}

function startHelper() {
  const helper = createTranscriptionHelper({
    spawnProcess: () => spawn(helperPath),
    requestTimeoutMs: 120000,
  });
  helper.start();
  return helper;
}

function readWav(file) {
  const bytes = fs.readFileSync(file);
  const dataAt = bytes.indexOf("data") + 8;
  const samples = new Float32Array((bytes.length - dataAt) / 2);
  for (let index = 0; index < samples.length; index++) samples[index] = bytes.readInt16LE(dataAt + index * 2) / 32768;
  return samples;
}

function envelope(samples) {
  const frame = SAMPLE_RATE / 100;
  const frames = [];
  for (let at = 0; at + frame <= samples.length; at += frame) {
    let sum = 0;
    for (let index = at; index < at + frame; index++) sum += samples[index] * samples[index];
    frames.push(Math.sqrt(sum / frame));
  }
  return frames;
}

// Where in the stand-in microphone's file the recording starts, found by
// sliding the recording's loudness contour along the file's.
function locateRecording(recorded, file) {
  const rec = envelope(recorded);
  const src = envelope(file);
  let best = { offset: 0, score: -Infinity };
  for (let offset = 0; offset + rec.length <= src.length; offset++) {
    let error = 0;
    for (let index = 0; index < rec.length; index++) error += (rec[index] - src[offset + index]) ** 2;
    if (-error > best.score) best = { offset, score: -error };
  }
  return { startMs: best.offset * 10, endMs: (best.offset + rec.length) * 10 };
}

// First and last 10 ms frames louder than a tenth of the clip's typical
// speech level. LibriSpeech segments carry some room tone at each end, so the
// press and release are placed relative to the speech itself.
function speechSpan(samples) {
  const frames = envelope(samples);
  const sorted = [...frames].sort((a, b) => a - b);
  const threshold = sorted[Math.floor(sorted.length * 0.9)] * 0.1;
  const first = frames.findIndex((level) => level > threshold);
  const last = frames.length - 1 - [...frames].reverse().findIndex((level) => level > threshold);
  return { startMs: first * 10, endMs: (last + 1) * 10 };
}

function paddedFile(clipFile, name) {
  const padded = path.join(outDir, `${name}-mic.wav`);
  const result = spawnSync("sox", [clipFile, padded, "pad", String(SILENCE_MS / 1000), String(SILENCE_MS / 1000)]);
  if (result.status !== 0) throw new Error(`sox failed: ${result.stderr}`);
  return padded;
}

function runCapture({ fakeAudio, pressAtMs, releaseAtMs, name, second }) {
  const outWav = path.join(outDir, `${name}-capture.wav`);
  const outJson = path.join(outDir, `${name}-capture.json`);
  fs.rmSync(outWav, { force: true });
  const electron = require(path.join(ROOT, "node_modules", "electron"));
  const run = spawnSync(electron, [path.join(__dirname, "captureHarness.js")], {
    env: {
      ...process.env,
      CAPTURE_HARNESS: JSON.stringify({
        captureDir, fakeAudio, pressAtMs, releaseAtMs, outWav, outJson,
        ...(second ? { secondPressAtMs: second.pressAtMs, secondReleaseAtMs: second.releaseAtMs } : {}),
      }),
    },
    encoding: "utf8",
    timeout: 60000,
  });
  fs.writeFileSync(path.join(outDir, `${name}-capture.log`), run.stderr || "");
  const info = JSON.parse(fs.readFileSync(outJson, "utf8"));
  if (info.error) throw new Error(`capture ${name}: ${info.error}`);
  return { ...info, outWav };
}

async function captureMode() {
  const manifest = JSON.parse(fs.readFileSync(path.join(CLIPS_DIR, "manifest.json"), "utf8"));
  const clips = manifest.clips.filter((clip) => clipSet === "all" || clip.kind === clipSet);
  const helper = startHelper();
  await helper.whenReady();
  const terms = await realisticTerms();
  const firstBoostedMs = await warmBoost(helper, terms);
  console.log(`first boosted request ${firstBoostedMs} ms`);

  // The fake microphone starts playing when the stream opens, a little
  // before capture.js reports ready. Press a known time after ready on a
  // calibration clip, find where that landed in the file, and shift every
  // later press by the difference. The lead-in is subtracted because the
  // recording starts that long before the press. `--ready-offset-ms` reuses
  // an earlier calibration: the contour match cannot find a recording that
  // call processing has reshaped.
  const leadInMs = Number(argument("lead-in-ms", "300"));
  let readyToFileMs = argument("ready-offset-ms", null);
  if (readyToFileMs === null) {
    const calibrationClip = path.join(CLIPS_DIR, `${manifest.clips.find((clip) => clip.kind === "short").id}.wav`);
    const calibrationFile = paddedFile(calibrationClip, "calibration");
    const calibration = runCapture({ fakeAudio: calibrationFile, pressAtMs: 1000, releaseAtMs: 1800, name: "calibration" });
    const located = locateRecording(readWav(calibration.outWav), readWav(calibrationFile));
    readyToFileMs = located.startMs + leadInMs - calibration.pressedAtMs;
  }
  readyToFileMs = Number(readyToFileMs);
  console.log(`file time = ready time + ${readyToFileMs} ms`);

  const rows = [];
  for (const clip of clips) {
    const clipFile = path.join(CLIPS_DIR, `${clip.id}.wav`);
        const span = speechSpan(readWav(clipFile));
    const speechStart = SILENCE_MS + span.startMs;
    const speechEnd = SILENCE_MS + span.endMs;
    const [pressAt, releaseAt] = clip.kind === "short" ? [speechStart + 120, speechEnd - 120] : [speechStart - 500, speechEnd + 300];
    const fakeAudio = paddedFile(clipFile, clip.id);
    const capture = runCapture({
      fakeAudio,
      pressAtMs: pressAt - readyToFileMs,
      releaseAtMs: releaseAt - readyToFileMs,
      name: clip.id,
    });
    const recorded = fs.readFileSync(capture.outWav);
    const place = locateRecording(readWav(capture.outWav), readWav(fakeAudio));

    const timed = async (wav) => {
      const startedAt = Date.now();
      const text = await helper.transcribe(wav, terms.prompt, "en", terms.names);
      return { text, ms: Date.now() - startedAt };
    };
    const whole = await timed(fs.readFileSync(clipFile));
    const captured = await timed(recorded);
    const score = (text) => wordErrors(clip.text, text);
    rows.push({
      id: clip.id,
      kind: clip.kind,
      reference: clip.text,
      wholeText: whole.text,
      capturedText: captured.text,
      wholeErrors: score(whole.text).errors,
      capturedErrors: score(captured.text).errors,
      referenceWords: wordErrors(clip.text, "").referenceWords,
      recordingStartInFileMs: place.startMs,
      recordingEndInFileMs: place.endMs,
      speechStartMs: speechStart,
      speechEndMs: speechEnd,
      recordingMs: place.endMs - place.startMs,
      stopToRecordingMs: capture.stopToRecordingMs,
      helperMs: captured.ms,
      stopToTextMs: capture.stopToRecordingMs + captured.ms,
      trackSettings: capture.trackSettings,
    });
    const row = rows[rows.length - 1];
    console.log(
      `${clip.id} ${clip.kind}: whole ${row.wholeErrors}/${row.referenceWords} captured ${row.capturedErrors}/${row.referenceWords}` +
        ` | recording ${row.recordingStartInFileMs - speechStart}..${row.recordingEndInFileMs - speechEnd} ms around speech` +
        ` | stop->text ${row.stopToTextMs} ms`,
    );
  }
  helper.stop();

  const rate = (key, kind) => {
    const subset = rows.filter((row) => row.kind === kind);
    const errors = subset.reduce((sum, row) => sum + row[key], 0);
    const total = subset.reduce((sum, row) => sum + row.referenceWords, 0);
    return total ? { errors, total, percent: Math.round((errors / total) * 1000) / 10 } : null;
  };
  const latencies = rows.map((row) => row.stopToTextMs).sort((a, b) => a - b);
  const p95 = latencies[Math.min(latencies.length - 1, Math.ceil(latencies.length * 0.95) - 1)];
  const summary = {
    captureDir,
    helperPath,
    shortWhole: rate("wholeErrors", "short"),
    shortCaptured: rate("capturedErrors", "short"),
    longWhole: rate("wholeErrors", "long"),
    longCaptured: rate("capturedErrors", "long"),
    stopToTextP95Ms: p95,
    termCount: terms.prompt.split(", ").length + terms.names.length,
    firstBoostedRequestMs: firstBoostedMs,
    rows,
  };
  fs.writeFileSync(path.join(outDir, "capture-summary.json"), JSON.stringify(summary, null, 2));
  console.log(JSON.stringify({ ...summary, rows: undefined }, null, 2));
}

// A second press 100 ms after the first release, inside its 200 ms tail:
// both recordings must arrive, each with its own press id, the first
// holding the whole first phrase.
async function tailMode() {
  const clipId = "84-121123-0027";
  const clipFile = path.join(CLIPS_DIR, `${clipId}.wav`);
  const manifest = JSON.parse(fs.readFileSync(path.join(CLIPS_DIR, "manifest.json"), "utf8"));
  const reference = manifest.clips.find((clip) => clip.id === clipId).text;
  const fakeAudio = paddedFile(clipFile, "tail");
  const span = speechSpan(readWav(clipFile));
  const readyToFileMs = Number(argument("ready-offset-ms", "-12"));
  const speechEnd = SILENCE_MS + span.endMs;
  const releaseAt = speechEnd + 50;
  const capture = runCapture({
    fakeAudio,
    name: "tail",
    pressAtMs: SILENCE_MS + span.startMs - 300 - readyToFileMs,
    releaseAtMs: releaseAt - readyToFileMs,
    second: { pressAtMs: releaseAt + 100 - readyToFileMs, releaseAtMs: releaseAt + 700 - readyToFileMs },
  });
  const helper = startHelper();
  await helper.whenReady();
  const first = await helper.transcribe(fs.readFileSync(capture.outWav), "", "en");
  helper.stop();
  const result = { arrivals: capture.arrivals, firstText: first, firstErrors: wordErrors(reference, first).errors, reference };
  fs.writeFileSync(path.join(outDir, "tail-summary.json"), JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));
}

function say(text, name) {
  const aiff = path.join(outDir, `${name}.aiff`);
  const wav = path.join(outDir, `${name}.wav`);
  spawnSync("say", ["-v", "Samantha", "-o", aiff, text]);
  const converted = spawnSync("afconvert", ["-f", "WAVE", "-d", "LEI16@16000", "-c", "1", aiff, wav]);
  if (converted.status !== 0) throw new Error(`afconvert failed for ${name}`);
  return fs.readFileSync(wav);
}

function silentWav(ms) {
  const samples = Math.round((ms / 1000) * SAMPLE_RATE);
  const wav = Buffer.alloc(44 + samples * 2);
  wav.write("RIFF", 0);
  wav.writeUInt32LE(36 + samples * 2, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(SAMPLE_RATE, 24);
  wav.writeUInt32LE(SAMPLE_RATE * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(samples * 2, 40);
  return wav;
}

async function helperMode() {
  const helper = startHelper();
  await helper.whenReady();
  const report = { names: [], shortAudio: [] };
  const terms = await realisticTerms();
  // OAuth and Zanzibar sit in the names list as decoys that no clip says.
  const decoys = ["OAuth", "Zanzibar"];
  report.firstBoostedRequestMs = await warmBoost(helper, { prompt: terms.prompt, names: [...terms.names, ...decoys] });
  console.log(`first boosted request ${report.firstBoostedRequestMs} ms`);

  const phrases = [
    { say: "Call Siobhan tomorrow", terms: ["Siobhan"], expected: "Siobhan" },
    { say: "the PostgreSQL migration", terms: ["PostgreSQL"], expected: "PostgreSQL" },
    { say: "Ask Saoirse about the Kubernetes cluster", terms: ["Saoirse", "Kubernetes"], expected: "Saoirse" },
    { say: "Open the Supabase dashboard", terms: ["Supabase"], expected: "Supabase" },
    { say: "Ping Nguyen about the Terraform module", terms: ["Nguyen", "Terraform"], expected: "Terraform" },
  ];
  for (const [index, phrase] of phrases.entries()) {
    const wav = say(phrase.say, `names-${index}`);
    const without = await helper.transcribe(wav, "", "en", []);
    const withTerms = await helper.transcribe(wav, terms.prompt, "en", [...phrase.terms, ...terms.names, ...decoys]);
    const unrelated = await helper.transcribe(wav, terms.prompt, "en", [...terms.names, ...decoys]);
    report.names.push({ spoken: phrase.say, without, withTerms, unrelatedList: unrelated, expected: phrase.expected });
    console.log(`"${phrase.say}": none -> "${without}" | listed -> "${withTerms}" | unrelated list -> "${unrelated}"`);
  }

  // A list of identifiers must leave ordinary speech alone: transcribe every
  // short LibriSpeech clip with and without the realistic list.
  const manifest = JSON.parse(fs.readFileSync(path.join(CLIPS_DIR, "manifest.json"), "utf8"));
  report.ordinarySpeech = [];
  for (const clip of manifest.clips.filter((entry) => entry.kind === "short")) {
    const wav = fs.readFileSync(path.join(CLIPS_DIR, `${clip.id}.wav`));
    const without = await helper.transcribe(wav, "", "en", []);
    const withList = await helper.transcribe(wav, terms.prompt, "en", [...terms.names, ...decoys]);
    report.ordinarySpeech.push({ id: clip.id, without, withList, same: without === withList });
  }
  console.log(`ordinary speech unchanged by an identifier list: ${report.ordinarySpeech.filter((row) => row.same).length}/${report.ordinarySpeech.length}`);

  for (const ms of [100, 300]) {
    for (const label of ["silence"]) {
      try {
        const text = await helper.transcribe(silentWav(ms), "", "en", []);
        report.shortAudio.push({ ms, label, status: "ok", text });
      } catch (error) {
        report.shortAudio.push({ ms, label, status: "error", reason: error.message });
      }
      console.log(JSON.stringify(report.shortAudio[report.shortAudio.length - 1]));
    }
  }
  helper.stop();
  fs.writeFileSync(path.join(outDir, "helper-summary.json"), JSON.stringify(report, null, 2));
}

(mode === "capture" ? captureMode() : mode === "helper" ? helperMode() : mode === "tail" ? tailMode() : Promise.reject(new Error("usage: run.js capture|helper"))).catch(
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
