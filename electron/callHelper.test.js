const test = require("node:test");
const assert = require("node:assert/strict");
const { EventEmitter } = require("node:events");
const { PassThrough } = require("node:stream");
const { createCallHelper } = require("./callHelper");

// Intent: OPEN-43 part 2 - the client carries the helper's call events and
// the record / stop commands, and re-arms detection if the helper restarts.

function fakeProcess() {
  const child = new EventEmitter();
  child.stdin = new PassThrough();
  child.stdout = new PassThrough();
  child.stderr = new PassThrough();
  child.requests = [];
  child.stdin.on("data", (data) => {
    for (const line of data.toString().trim().split("\n")) if (line) child.requests.push(JSON.parse(line));
  });
  return child;
}

const turn = () => new Promise((resolve) => setImmediate(resolve));

test("forwards call and recording events from the helper", async () => {
  const child = fakeProcess();
  const helper = createCallHelper({ spawnProcess: () => child });
  const seen = [];
  helper.onCallStarted((c) => seen.push(["started", c]));
  helper.onCallEnded(() => seen.push(["ended"]));
  helper.onRecordingStopped((r) => seen.push(["stopped", r.reason, r.micPath, r.appPath]));
  helper.start();
  child.stdout.write('{"event":"call-started","bundleId":"us.zoom.xos","name":"zoom.us"}\n');
  child.stdout.write('{"event":"call-ended"}\n');
  child.stdout.write('{"event":"recording-stopped","reason":"stop","micPath":"/m.wav","appPath":null}\n');
  await turn();
  assert.deepEqual(seen, [
    ["started", { bundleId: "us.zoom.xos", name: "zoom.us" }],
    ["ended"],
    ["stopped", "stop", "/m.wav", null],
  ]);
  helper.stop();
});

test("startRecording sends dir and bundle id and reports whether the app track runs", async () => {
  const child = fakeProcess();
  const helper = createCallHelper({ spawnProcess: () => child });
  helper.start();
  const pending = helper.startRecording({ dir: "/calls/1", bundleId: "us.zoom.xos" });
  await turn();
  assert.deepEqual(child.requests, [{ id: "1", cmd: "record", dir: "/calls/1", bundleId: "us.zoom.xos" }]);
  child.stdout.write('{"id":"1","status":"ok","appTrack":false,"warning":"tap refused"}\n');
  assert.deepEqual(await pending, { appTrack: false, warning: "tap refused" });
  helper.stop();
});

test("a refused recording rejects with the helper's reason", async () => {
  const child = fakeProcess();
  const helper = createCallHelper({ spawnProcess: () => child });
  helper.start();
  const pending = helper.startRecording({ dir: "/d", bundleId: "b" });
  await turn();
  child.stdout.write('{"id":"1","status":"error","reason":"already recording"}\n');
  await assert.rejects(pending, /already recording/);
  helper.stop();
});

test("detection is sent once the helper is ready and again after a restart", async () => {
  const children = [];
  const timers = [];
  const helper = createCallHelper({
    spawnProcess: () => {
      const child = fakeProcess();
      children.push(child);
      return child;
    },
    setRestartTimer: (fn) => timers.push(fn),
    stderr: { write() {} },
  });
  helper.setDetecting(true);
  helper.start();
  children[0].stdout.write('{"event":"ready","supported":true}\n');
  await turn();
  assert.deepEqual(children[0].requests, [{ cmd: "detect", enabled: true }]);

  children[0].emit("exit", 1);
  timers[0]();
  children[1].stdout.write('{"event":"ready","supported":true}\n');
  await turn();
  assert.deepEqual(children[1].requests, [{ cmd: "detect", enabled: true }]);
  helper.stop();
});

test("an unsupported macOS is never asked to detect", async () => {
  const child = fakeProcess();
  const helper = createCallHelper({ spawnProcess: () => child });
  helper.setDetecting(true);
  helper.start();
  child.stdout.write('{"event":"ready","supported":false}\n');
  helper.setDetecting(true);
  await turn();
  assert.deepEqual(child.requests, []);
  helper.stop();
});

test("a helper that exits mid-recording reports a stopped recording so the pill can reset", async () => {
  const child = fakeProcess();
  const helper = createCallHelper({ spawnProcess: () => child, setRestartTimer: () => {}, stderr: { write() {} } });
  const stopped = [];
  helper.onRecordingStopped((r) => stopped.push(r));
  helper.start();
  const pending = helper.startRecording({ dir: "/calls/1", bundleId: "us.zoom.xos" });
  await turn();
  child.stdout.write('{"id":"1","status":"ok","appTrack":true}\n');
  await pending;
  child.emit("exit", 1);
  assert.deepEqual(stopped, [
    { reason: "helper-exited", micPath: "/calls/1/mic.wav", appPath: "/calls/1/app.wav", micSeconds: null, appSeconds: null },
  ]);
});

test("a helper that exits when no recording was running reports nothing stopped", async () => {
  const child = fakeProcess();
  const helper = createCallHelper({ spawnProcess: () => child, setRestartTimer: () => {}, stderr: { write() {} } });
  const stopped = [];
  helper.onRecordingStopped((r) => stopped.push(r));
  helper.start();
  child.emit("exit", 1);
  assert.deepEqual(stopped, []);
});
