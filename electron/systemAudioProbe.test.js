const test = require("node:test");
const assert = require("node:assert/strict");
const { createSystemAudioProbe } = require("./systemAudioProbe");

// Intent: System Audio Recording has no status API, so the call helper
// answers it from a fresh process (OPEN-43 part 2).

function probeReplying(stdout, error = null, calls = []) {
  return createSystemAudioProbe({
    binPath: "/bin/call-helper",
    run: (bin, args, options, callback) => {
      calls.push({ bin, args });
      callback(error, stdout);
    },
  });
}

test("check asks the call helper with --check and returns its answer", async () => {
  const calls = [];
  assert.equal(await probeReplying('{"systemAudio":"granted"}\n', null, calls).check(), "granted");
  assert.deepEqual(calls, [{ bin: "/bin/call-helper", args: ["--check"] }]);
});

test("a helper that fails or answers oddly reads as unknown, never as a grant or a denial", async () => {
  assert.equal(await probeReplying("", new Error("spawn failed")).check(), "unknown");
  assert.equal(await probeReplying("nope").check(), "unknown");
  assert.equal(await probeReplying('{"systemAudio":"yes"}').check(), "unknown");
});

test("request raises the prompt through --request systemAudio", async () => {
  const calls = [];
  assert.equal(await probeReplying('{"systemAudio":"denied"}', null, calls).request(), "denied");
  assert.deepEqual(calls[0].args, ["--request", "systemAudio"]);
});
