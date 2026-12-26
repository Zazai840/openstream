// Stands in for resources/bin/call-helper, the one part of a call that needs a
// real call app and a live microphone. drive.mjs loads this file into Electron
// with -r, before the app's own code, so the app itself is unchanged; the same
// file, run with --helper, is the stand-in process. It speaks the protocol at
// the top of native/call-helper/Sources/call-helper/main.swift.
const childProcess = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

if (process.argv.includes("--helper")) runHelper();
else {
  const realSpawn = childProcess.spawn;
  childProcess.spawn = (command, ...rest) =>
    path.basename(String(command)) === "call-helper"
      ? realSpawn(process.execPath, [__filename, "--helper"], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } })
      : realSpawn(command, ...rest);
}

function runHelper() {
  const callFile = process.env.OPENSTREAM_CHECK_CALL;
  const emit = (message) => process.stdout.write(`${JSON.stringify(message)}\n`);
  const seconds = (file) => (fs.statSync(file).size - 44) / 32000;
  let call = null;
  let recording = null;

  // A call "starts" when drive.mjs writes the call file.
  setInterval(() => {
    if (!fs.existsSync(callFile)) return;
    call = JSON.parse(fs.readFileSync(callFile, "utf8"));
    fs.rmSync(callFile);
    emit({ event: "call-started", bundleId: call.bundleId, name: call.name });
  }, 200);

  require("node:readline")
    .createInterface({ input: process.stdin })
    .on("line", (line) => {
      const { id, cmd, dir } = JSON.parse(line);
      if (cmd === "record") {
        fs.mkdirSync(dir, { recursive: true });
        recording = { micPath: path.join(dir, "mic.wav"), appPath: path.join(dir, "app.wav") };
        fs.copyFileSync(call.mic, recording.micPath);
        fs.copyFileSync(call.app, recording.appPath);
        emit({ id, status: "ok", appTrack: true });
      } else if (cmd === "stop") {
        if (recording) {
          const { micPath, appPath } = recording;
          recording = null;
          emit({ event: "recording-stopped", reason: "stop", micPath, appPath, micSeconds: seconds(micPath), appSeconds: seconds(appPath) });
          emit({ event: "call-ended" });
        }
        emit({ id, status: "ok" });
      }
    })
    .on("close", () => process.exit(0));
  emit({ event: "ready", supported: true });
}
