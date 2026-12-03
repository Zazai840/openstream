const test = require("node:test");
const assert = require("node:assert/strict");
const { createPermissionWatcher } = require("./permissionWatcher");
const { evaluatePermissions } = require("./permissions");

// Intent: the captain's "even when you give accessibility permissions, the
// app doesn't pick it up ... this should happen immediately" (OPEN-26).

function verdict(accessibility, inputMonitoring = "granted", microphone = "granted") {
  return evaluatePermissions({ accessibility, inputMonitoring, microphone });
}

function fakeTimers() {
  const scheduled = [];
  return {
    scheduled,
    setTimer: (fn, ms) => {
      const entry = { fn, ms };
      scheduled.push(entry);
      return entry;
    },
    clearTimer: (entry) => {
      const i = scheduled.indexOf(entry);
      if (i >= 0) scheduled.splice(i, 1);
    },
    async fire() {
      const entry = scheduled.shift();
      await entry.fn();
      await new Promise((r) => setImmediate(r));
    },
  };
}

test("a grant made after launch is reported once, as newly granted, without any manual re-check", async () => {
  const readings = [verdict(false), verdict(false), verdict(true), verdict(true)];
  const timers = fakeTimers();
  const changes = [];
  const watcher = createPermissionWatcher({
    check: async () => readings.shift(),
    onChange: (v, info) => changes.push({ ok: v.ok, ...info }),
    fastMs: 1000,
    slowMs: 10000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  watcher.start();
  for (let i = 0; i < 4; i++) await timers.fire();

  assert.deepEqual(changes, [
    { ok: false, newlyGranted: [], first: true },
    { ok: true, newlyGranted: ["accessibility"], first: false },
  ]);
});

test("polls every second while a required grant is missing and slows down once all are granted", async () => {
  const readings = [verdict(false), verdict(true), verdict(true)];
  const timers = fakeTimers();
  const watcher = createPermissionWatcher({
    check: async () => readings.shift(),
    onChange: () => {},
    fastMs: 1000,
    slowMs: 10000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  watcher.start();
  const delays = [timers.scheduled[0].ms];
  await timers.fire();
  delays.push(timers.scheduled[0].ms);
  await timers.fire();
  delays.push(timers.scheduled[0].ms);

  assert.deepEqual(delays, [0, 1000, 10000]);
});

test("a revoked grant is reported as a change with nothing newly granted", async () => {
  const readings = [verdict(true), verdict(false)];
  const timers = fakeTimers();
  const changes = [];
  const watcher = createPermissionWatcher({
    check: async () => readings.shift(),
    onChange: (v, info) => changes.push({ ok: v.ok, newlyGranted: info.newlyGranted }),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  watcher.start();
  await timers.fire();
  await timers.fire();

  assert.deepEqual(changes, [
    { ok: true, newlyGranted: [] },
    { ok: false, newlyGranted: [] },
  ]);
});

test("pollNow reads once even when the timer's own reading is in flight, and stop cancels the timer", async () => {
  let calls = 0;
  let release;
  const gate = new Promise((r) => (release = r));
  const timers = fakeTimers();
  const watcher = createPermissionWatcher({
    check: async () => {
      calls += 1;
      await gate;
      return verdict(true);
    },
    onChange: () => {},
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  const a = watcher.pollNow();
  const b = watcher.pollNow();
  release();
  await Promise.all([a, b]);
  assert.equal(calls, 1);

  watcher.start();
  watcher.stop();
  assert.equal(timers.scheduled.length, 0);
});
