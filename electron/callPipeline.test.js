const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createCallStore } = require("./callStore");
const { createCallPipeline } = require("./callPipeline");

function setup(overrides = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "pipe-"));
  const store = createCallStore({ dir });
  const callDir = path.join(dir, "2026-12-05T10-00-00-000Z");
  fs.mkdirSync(callDir);
  const record = {
    appName: "Zoom", startedAt: 1, endedAt: 2, micSeconds: 30,
    micPath: path.join(callDir, "mic.wav"), appPath: path.join(callDir, "app.wav"),
  };
  fs.writeFileSync(record.micPath, "m");
  fs.writeFileSync(record.appPath, "a");
  const turns = [{ speaker: "You", start: 0, end: 2, text: "hello" }];
  const log = [];
  const pipeline = createCallPipeline({
    store,
    transcribeCall: async (args) => (log.push(["transcribe", args]), { turns }),
    transcribeFile: async () => "mic only words",
    summarise: async () => (log.push(["summarise"]), { overview: "o", decisions: [], actionItems: [], openQuestions: [] }),
    ...overrides,
  });
  return { store, record, pipeline, log, turns };
}

// Source: OPEN-43 - transcript, then the audio rule, then the summary.
test("a recorded call is transcribed, its audio deleted, then summarised", async () => {
  const { store, record, pipeline, log } = setup();
  await pipeline.add(record);
  const call = store.list()[0];
  assert.equal(call.status, "ready");
  assert.equal(call.turns.length, 1);
  assert.equal(call.summary.overview, "o");
  assert.equal(call.audioDeleted, true);
  assert.equal(fs.existsSync(record.micPath), false);
  assert.deepEqual(log.map((l) => l[0]), ["transcribe", "summarise"]);
  assert.equal(log[0][1].callPath, record.appPath);
});

test("a failed summary keeps the transcript, and retry only summarises", async () => {
  let fail = true;
  const { store, record, pipeline, log } = setup({
    summarise: async () => {
      if (fail) throw new Error("no network");
      return { overview: "o", decisions: [], actionItems: [], openQuestions: [] };
    },
  });
  await pipeline.add(record);
  let call = store.list()[0];
  assert.equal(call.status, "failed");
  assert.equal(call.failedAt, "summarising");
  assert.equal(call.turns.length, 1);
  fail = false;
  assert.equal(pipeline.retry(call.id), true);
  await new Promise((resolve) => setImmediate(resolve));
  call = store.get(call.id);
  assert.equal(call.status, "ready");
  assert.equal(log.filter((l) => l[0] === "transcribe").length, 1);
});

test("a failed transcription keeps the audio for a retry", async () => {
  const { store, record, pipeline } = setup({
    transcribeCall: async () => { throw new Error("model not ready"); },
  });
  await pipeline.add(record);
  const call = store.list()[0];
  assert.equal(call.failedAt, "transcribing");
  assert.equal(fs.existsSync(record.micPath), true);
});

test("a call with no call-app track becomes one You turn", async () => {
  const { store, record, pipeline } = setup();
  await pipeline.add({ ...record, appPath: undefined });
  assert.deepEqual(store.list()[0].turns, [{ speaker: "You", start: 0, end: 30, text: "mic only words" }]);
});

test("a call with no speech is ready without a summary", async () => {
  const { store, record, pipeline, log } = setup({ transcribeCall: async () => ({ turns: [] }) });
  await pipeline.add(record);
  assert.equal(store.list()[0].status, "ready");
  assert.equal(log.length, 0);
});

test("work interrupted by a quit is marked failed on the next launch", () => {
  const { store, pipeline } = setup();
  store.save({ id: "x", startedAt: 1, status: "summarising" });
  pipeline.recover();
  assert.equal(store.get("x").status, "failed");
  assert.equal(store.get("x").failedAt, "summarising");
});
