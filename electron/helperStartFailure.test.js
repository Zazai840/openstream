const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createAccessibilityHelper } = require("./accessibilityHelper");
const { createCallHelper } = require("./callHelper");
const { createTranscriptionHelper } = require("./transcriptionHelper");

// Intent (bug fix): a helper that cannot start, or dies while a request is
// written to it, is logged, fails the waiting request and is started again.
// These use real processes: an unhandled "error" event fails the test, as it
// raised the app's error box.

const CLIENTS = [
  {
    name: "accessibility-helper",
    create: createAccessibilityHelper,
    request: (helper) => helper.deliver("Some text."),
    reply: '"status":"delivered"',
    expected: { kind: "inserted" },
  },
  {
    name: "transcription-helper",
    create: createTranscriptionHelper,
    request: (helper) => helper.transcribe(Buffer.alloc(1000)),
    reply: '"status":"ok","text":"hello"',
    expected: "hello",
  },
  {
    name: "call-helper",
    create: createCallHelper,
    request: (helper) => helper.startRecording({ dir: "/calls/1", bundleId: "us.zoom.xos" }),
    reply: '"status":"ok","appTrack":true',
    expected: { appTrack: true, warning: null },
  },
];

const spawnWorking = (reply) =>
  spawn("/bin/sh", [
    "-c",
    `while read -r line; do id=\${line#*'"id":"'}; printf '{"id":"%s",%s}\\n' "\${id%%'"'*}" '${reply}'; done`,
  ]);

// The first process is the broken one; the next one works.
function startBroken(t, client, spawnBroken) {
  const log = [];
  let restart;
  let starts = 0;
  const helper = client.create({
    spawnProcess: () => (++starts === 1 ? spawnBroken() : spawnWorking(client.reply)),
    setRestartTimer: (callback) => {
      restart = callback;
      return 1;
    },
    clearRestartTimer: () => {},
    stderr: { write: (chunk) => log.push(chunk) },
  });
  t.after(() => helper.stop());
  helper.start();
  return { helper, log, restart: () => restart() };
}

for (const client of CLIENTS) {
  test(`${client.name}: a missing binary fails the waiting request and is retried`, async (t) => {
    const { helper, log, restart } = startBroken(t, client, () => spawn("/nonexistent/helper"));

    await assert.rejects(client.request(helper), /exited before replying/);
    assert.deepEqual(log, [
      `[${client.name}] failed to start (spawn /nonexistent/helper ENOENT), restarting in 1000ms\n`,
    ]);

    restart();
    assert.deepEqual(await client.request(helper), client.expected);
  });

  test(`${client.name}: a damaged binary is logged and retried`, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "openstream-helper-"));
    t.after(() => fs.rmSync(dir, { recursive: true }));
    const damaged = path.join(dir, "helper");
    fs.writeFileSync(damaged, Buffer.from("cffaedfe00000001", "hex"), { mode: 0o755 });
    const { helper, log, restart } = startBroken(t, client, () => spawn(damaged));

    await assert.rejects(client.request(helper), /is not running/);
    assert.deepEqual(log, [`[${client.name}] failed to start (spawn ENOEXEC), restarting in 1000ms\n`]);

    restart();
    assert.deepEqual(await client.request(helper), client.expected);
  });

  test(`${client.name}: a helper that dies during a write fails that request and is retried`, async (t) => {
    let broken;
    const { helper, log, restart } = startBroken(t, client, () => {
      broken = spawn("/bin/sh", ["-c", "exec 0<&-; echo closed; exec sleep 30"]);
      return broken;
    });
    await new Promise((resolve) => broken.stdout.once("data", resolve));
    // The pipe closes once the write has failed, so the exit always comes after.
    broken.stdin.once("close", () => broken.kill());

    await assert.rejects(client.request(helper), /exited before replying/);
    assert.deepEqual(log, [`[${client.name}] exited unexpectedly (code null), restarting in 1000ms\n`]);

    restart();
    assert.deepEqual(await client.request(helper), client.expected);
  });
}
