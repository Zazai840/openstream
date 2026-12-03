const test = require("node:test");
const assert = require("node:assert/strict");
const { createPermissionProbe } = require("./permissionProbe");

// Intent: the resident accessibility helper answers Accessibility from a
// stale per-process cache (OPEN-25), so permissions are asked of a fresh
// process via --check.

function probeReplying(stdout, error = null, calls = []) {
  return createPermissionProbe({
    binPath: "/bin/accessibility-helper",
    run: (bin, args, options, callback) => {
      calls.push({ bin, args });
      callback(error, stdout);
    },
  });
}

test("check asks a fresh helper process with --check and parses its one JSON line", async () => {
  const calls = [];
  const probe = probeReplying('{"accessibility":true,"inputMonitoring":"granted"}\n', null, calls);
  assert.deepEqual(await probe.check(), { accessibility: true, inputMonitoring: "granted" });
  assert.deepEqual(calls, [{ bin: "/bin/accessibility-helper", args: ["--check"] }]);
});

test("check resolves null when the process fails or prints something else", async () => {
  assert.equal(await probeReplying("", new Error("spawn failed")).check(), null);
  assert.equal(await probeReplying("not json").check(), null);
  assert.equal(await probeReplying('{"inputMonitoring":"granted"}').check(), null);
});

test("an unreadable Input Monitoring answer becomes unknown", async () => {
  assert.deepEqual(await probeReplying('{"accessibility":false}').check(), {
    accessibility: false,
    inputMonitoring: "unknown",
  });
});

test("request raises the prompt for the two helper-owned grants only", async () => {
  const calls = [];
  const probe = probeReplying("", null, calls);
  await probe.request("accessibility");
  await probe.request("inputMonitoring");
  await assert.rejects(probe.request("microphone"));
  assert.deepEqual(
    calls.map((c) => c.args),
    [
      ["--request", "accessibility"],
      ["--request", "inputMonitoring"],
    ],
  );
});
