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

// Intent: OPEN-27 review - a probe that fails must not read as a revoked
// grant, or the next good reading restarts the resident helper mid-insertion.
test("a reading the probe could not make changes nothing, so recovery is not reported as a new grant", async () => {
  const readings = [verdict(true), null, verdict(true)];
  const timers = fakeTimers();
  const changes = [];
  const watcher = createPermissionWatcher({
    check: async () => readings.shift(),
    onChange: (v, info) => changes.push(info.newlyGranted),
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  watcher.start();
  for (let i = 0; i < 3; i++) await timers.fire();

  assert.deepEqual(changes, [[]]);
  assert.equal(watcher.latest().ok, true);
});

// Intent: OPEN-27 review - the cadence follows whether anyone is waiting on a
// grant (the microphone counts), not whether the required two are granted.
test("keeps polling fast while wantsFast says a grant is awaited, even if every required grant is in", async () => {
  const timers = fakeTimers();
  const micOnly = verdict(true, "granted", "pending");
  let awaited = true;
  const watcher = createPermissionWatcher({
    check: async () => micOnly,
    wantsFast: (v) => awaited && v.grants.microphone !== "granted",
    onChange: () => {},
    fastMs: 1000,
    slowMs: 10000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  watcher.start();
  await timers.fire();
  assert.equal(timers.scheduled[0].ms, 1000);
  awaited = false;
  await timers.fire();
  assert.equal(timers.scheduled[0].ms, 10000);
});

test("wake replaces a pending slow wait with an immediate poll", async () => {
  const timers = fakeTimers();
  const watcher = createPermissionWatcher({
    check: async () => verdict(true),
    onChange: () => {},
    slowMs: 10000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  watcher.start();
  await timers.fire();
  assert.equal(timers.scheduled[0].ms, 10000);
  watcher.wake();
  assert.deepEqual(timers.scheduled.map((t) => t.ms), [0]);
});

// Intent: OPEN-27 review - opening the window while a probe is in flight must
// not leave two polling loops, each starting a helper process every second.
test("wake while a reading is in flight leaves exactly one loop scheduled once the reading ends", async () => {
  const timers = fakeTimers();
  let release;
  let calls = 0;
  const watcher = createPermissionWatcher({
    check: () => {
      calls += 1;
      return calls === 1 ? new Promise((r) => (release = () => r(verdict(false)))) : Promise.resolve(verdict(false));
    },
    onChange: () => {},
    fastMs: 1000,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  watcher.start();
  const firstTick = timers.fire();
  await new Promise((r) => setImmediate(r));
  watcher.wake();
  release();
  await firstTick;

  assert.deepEqual(timers.scheduled.map((t) => t.ms), [0]);
  await timers.fire();
  assert.deepEqual(timers.scheduled.map((t) => t.ms), [1000]);
});

// Source: OPEN-111 group I - with everything granted and nobody looking, the
// watcher stops reading; wake() reads again at once.
test("stops polling when isIdle says so, and wake resumes it", async () => {
  let reads = 0;
  let idle = true;
  const timers = fakeTimers();
  const watcher = createPermissionWatcher({
    check: async () => {
      reads += 1;
      return verdict(true);
    },
    onChange: () => {},
    isIdle: () => idle,
    setTimer: timers.setTimer,
    clearTimer: timers.clearTimer,
  });
  watcher.start();
  await timers.fire();
  assert.equal(reads, 1);
  assert.equal(timers.scheduled.length, 0, "no further read is scheduled while idle");

  idle = false;
  watcher.wake();
  await timers.fire();
  assert.equal(reads, 2);
  assert.equal(timers.scheduled.length, 1, "polling carries on once something is looking");
});
