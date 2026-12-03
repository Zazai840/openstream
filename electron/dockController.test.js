const test = require("node:test");
const assert = require("node:assert/strict");
const { createDockController } = require("./dockController");

// Intent: menu bar always, Dock icon only while the window is open
// (the captain's choice on OPEN-25), without stranding an icon behind
// Electron's one-second dock.hide() floor (docs/research/issue-208).

function setup({ windowOpen = false } = {}) {
  const calls = [];
  const state = { windowOpen, visible: false, timers: [] };
  const dock = {
    hide: () => {
      calls.push("hide");
      state.visible = false;
    },
    show: async () => {
      calls.push("show");
      state.visible = true;
    },
    isVisible: () => state.visible,
  };
  const controller = createDockController({
    dock,
    isWindowOpen: () => state.windowOpen,
    hideDelayMs: 1200,
    setTimer: (fn, ms) => {
      const t = { fn, ms };
      state.timers.push(t);
      return t;
    },
    clearTimer: (t) => {
      state.timers = state.timers.filter((x) => x !== t);
    },
  });
  return { calls, state, controller };
}

test("opening the window shows the Dock icon; closing it hides the icon only after the delay", async () => {
  const { calls, state, controller } = setup();
  await controller.windowOpened();
  controller.windowClosed();
  assert.deepEqual(calls, ["show"]);
  assert.equal(state.timers[0].ms, 1200);
  state.timers[0].fn();
  assert.deepEqual(calls, ["show", "hide"]);
});

test("reopening the window inside the delay cancels the pending hide", async () => {
  const { calls, state, controller } = setup();
  await controller.windowOpened();
  controller.windowClosed();
  state.windowOpen = true;
  await controller.windowOpened();
  assert.equal(state.timers.length, 0);
  assert.deepEqual(calls, ["show"]);
});

test("a hide that fires while a window exists again does nothing", async () => {
  const { calls, state, controller } = setup();
  await controller.windowOpened();
  controller.windowClosed();
  state.windowOpen = true;
  state.timers[0].fn();
  assert.deepEqual(calls, ["show"]);
});
