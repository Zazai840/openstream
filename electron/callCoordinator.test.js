const test = require("node:test");
const assert = require("node:assert/strict");
const { createCallCoordinator } = require("./callCoordinator");

// Intent: OPEN-43 part 2 - the pill asks Transcribe or Not now; nothing is
// recorded before Transcribe; recording runs until the call ends or Stop.

const ZOOM = { bundleId: "us.zoom.xos", name: "zoom.us" };

function setup({ enabled = true, busy = false, startResult = { appTrack: true }, startError = null } = {}) {
  const log = [];
  const state = { enabled, busy };
  const helper = {
    startRecording: async (args) => {
      log.push(["startRecording", args]);
      if (startError) throw startError;
      return startResult;
    },
    stopRecording: async () => log.push(["stopRecording"]),
  };
  const coordinator = createCallCoordinator({
    helper,
    ui: {
      showPrompt: (d) => log.push(["prompt", d.name]),
      showRecording: (d) => log.push(["recording", d.name, d.micOnly]),
      showMessage: (t) => log.push(["message", t]),
      hide: () => log.push(["hide"]),
    },
    isDetectionEnabled: () => state.enabled,
    isOverlayBusy: () => state.busy,
    newRecordingDir: (t) => `/calls/${t}`,
    writeMetadata: (r) => log.push(["metadata", r.endedBy]),
    onRecorded: (r) => log.push(["recorded", r.micPath, r.appPath]),
    now: () => 1000,
  });
  return { coordinator, log, state };
}

test("a detected call asks first and records nothing", () => {
  const { coordinator, log } = setup();
  coordinator.onCallStarted(ZOOM);
  assert.deepEqual(log, [["prompt", "zoom.us"]]);
});

test("Not now records nothing and does not ask again during the same call", () => {
  const { coordinator, log } = setup();
  coordinator.onCallStarted(ZOOM);
  coordinator.decline();
  coordinator.onCallStarted(ZOOM);
  assert.deepEqual(log, [["prompt", "zoom.us"], ["hide"]]);
  coordinator.onCallEnded();
  coordinator.onCallStarted(ZOOM);
  assert.equal(log.filter((e) => e[0] === "prompt").length, 2);
  assert.equal(log.some((e) => e[0] === "startRecording"), false);
});

test("Transcribe records into a new folder and Stop ends it with the files reported", async () => {
  const { coordinator, log } = setup();
  coordinator.onCallStarted(ZOOM);
  await coordinator.accept();
  assert.deepEqual(log.find((e) => e[0] === "startRecording"), ["startRecording", { dir: "/calls/1000", bundleId: "us.zoom.xos" }]);
  await coordinator.stop();
  coordinator.onRecordingStopped({ reason: "stop", micPath: "/calls/1000/mic.wav", appPath: "/calls/1000/app.wav" });
  assert.deepEqual(log.slice(-3), [
    ["message", "Call recording saved"],
    ["metadata", "stop"],
    ["recorded", "/calls/1000/mic.wav", "/calls/1000/app.wav"],
  ]);
});

test("a call that ends by itself finishes the recording the helper reports", async () => {
  const { coordinator, log } = setup();
  coordinator.onCallStarted(ZOOM);
  await coordinator.accept();
  coordinator.onCallEnded();
  coordinator.onRecordingStopped({ reason: "call-ended", micPath: "/m.wav", appPath: null });
  assert.deepEqual(log.at(-1), ["recorded", "/m.wav", null]);
});

test("a recording without the app track says only the user's side is recorded", async () => {
  const { coordinator, log } = setup({ startResult: { appTrack: false } });
  coordinator.onCallStarted(ZOOM);
  await coordinator.accept();
  assert.deepEqual(log.filter((e) => e[0] === "recording").at(-1), ["recording", "zoom.us", true]);
});

test("a helper that cannot start recording leaves nothing recording and says so", async () => {
  const { coordinator, log } = setup({ startError: new Error("no mic") });
  coordinator.onCallStarted(ZOOM);
  await coordinator.accept();
  assert.deepEqual(log.at(-1), ["message", "Couldn't start recording the call"]);
  assert.equal(log.some((e) => e[0] === "stopRecording"), true, "a late-starting helper is told to stop");
  assert.equal(coordinator.isShowingPill(), false);
});

test("with Detect calls off a call is ignored", () => {
  const { coordinator, log } = setup({ enabled: false });
  coordinator.onCallStarted(ZOOM);
  assert.deepEqual(log, []);
});

test("turning Detect calls off closes an open prompt but not a recording", async () => {
  const open = setup();
  open.coordinator.onCallStarted(ZOOM);
  open.coordinator.detectionDisabled();
  assert.deepEqual(open.log.at(-1), ["hide"]);

  const running = setup();
  running.coordinator.onCallStarted(ZOOM);
  await running.coordinator.accept();
  running.coordinator.detectionDisabled();
  assert.equal(running.coordinator.isShowingPill(), true);
});

test("a prompt waits for a dictation to finish instead of replacing its pill", () => {
  const { coordinator, log, state } = setup({ busy: true });
  coordinator.onCallStarted(ZOOM);
  assert.deepEqual(log, []);
  state.busy = false;
  assert.equal(coordinator.overlayFree(), true);
  assert.deepEqual(log, [["prompt", "zoom.us"]]);
});

test("a prompt that loses the overlay to a dictation comes back afterwards", () => {
  const { coordinator, log } = setup();
  coordinator.onCallStarted(ZOOM);
  coordinator.overlayTaken();
  assert.equal(coordinator.isShowingPill(), false);
  assert.equal(coordinator.overlayFree(), true);
  assert.equal(log.filter((e) => e[0] === "prompt").length, 2);
});

test("a call that ends while its prompt waits is never offered", () => {
  const { coordinator, log, state } = setup({ busy: true });
  coordinator.onCallStarted(ZOOM);
  coordinator.onCallEnded();
  state.busy = false;
  assert.equal(coordinator.overlayFree(), false);
  assert.deepEqual(log, []);
});

test("a recording pill returns after a dictation and the overlay is not faded", async () => {
  const { coordinator, log } = setup();
  coordinator.onCallStarted(ZOOM);
  await coordinator.accept();
  coordinator.overlayTaken();
  assert.equal(coordinator.overlayFree(), true);
  assert.equal(log.filter((e) => e[0] === "recording").length, 3);
});
