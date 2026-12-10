const test = require("node:test");
const assert = require("node:assert/strict");
const { createModelStatusReflector, surfaceForMissingModels } = require("./windowFocusRule");

// Source: AGENTS.md invariant "The desktop window must never be opened or
// focused from the dictation pipeline" (issue #208); OPEN-111 audit finding A.
test("a model failure updates the tray and the open window and opens nothing", () => {
  const calls = [];
  const failedModels = new Set();
  const reflect = createModelStatusReflector({
    failedModels,
    refreshTray: () => calls.push("tray"),
    notifyWindow: (channel) => calls.push(`window:${channel}`),
    log: () => {},
  });

  reflect("rewrite", "failed");
  assert.deepEqual([...failedModels], ["rewrite"]);
  assert.deepEqual(calls, ["tray", "window:health-changed"]);

  reflect("rewrite", "running");
  assert.equal(failedModels.size, 0);
});

test("missing models open the onboarding window on a normal launch but not at login", () => {
  assert.equal(surfaceForMissingModels({ launchedAtLogin: false }), "permissions");
  assert.equal(surfaceForMissingModels({ launchedAtLogin: true }), null);
});
