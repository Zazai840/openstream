const test = require("node:test");
const assert = require("node:assert/strict");
const { createOverlayFade } = require("./overlayFade");

function harness() {
  const log = [];
  let pending = null;
  const fade = createOverlayFade({
    sendLeaving: () => log.push("leaving"),
    hide: () => log.push("hide"),
    setTimer: (fn, ms) => { pending = { fn, ms }; return pending; },
    clearTimer: (t) => { if (pending === t) pending = null; },
  });
  return { fade, log, fire: () => { const p = pending; pending = null; p && p.fn(); }, pending: () => pending };
}

// Source: OPEN-31 - fade out in 150 ms, then hide; a new recording cancels the pending hide.
test("leaving announces the fade and hides the window after 150 ms", () => {
  const { fade, log, fire, pending } = harness();
  fade.leave();
  assert.deepEqual(log, ["leaving"]);
  assert.equal(pending().ms, 150);
  fire();
  assert.deepEqual(log, ["leaving", "hide"]);
});

test("a new recording during the fade cancels the hide", () => {
  const { fade, log, fire } = harness();
  fade.leave();
  fade.cancel();
  fire();
  assert.deepEqual(log, ["leaving"]);
  assert.equal(fade.isLeaving(), false);
});

test("a second leave while fading does not restart the fade", () => {
  const { fade, log } = harness();
  fade.leave();
  fade.leave();
  assert.deepEqual(log, ["leaving"]);
});
