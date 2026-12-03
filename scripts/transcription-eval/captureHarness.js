// Electron main process for one capture run: loads the real hidden capture
// window (captureWindow.html, capture.js, capturePreload.js) with a stand-in
// microphone - Chromium's fake audio device playing a WAV file - presses and
// releases push-to-talk at the given times, and writes out the WAV that
// capture.js produced. It plays main.js's part of the capture IPC contract
// and nothing else.
//
// Configuration arrives as JSON in CAPTURE_HARNESS:
//   { captureDir, fakeAudio, pressAtMs, releaseAtMs, outWav, outJson }
// Times are milliseconds after capture.js reports ready.
const { app, BrowserWindow, ipcMain } = require("electron");
const fs = require("node:fs");
const path = require("node:path");

const config = JSON.parse(process.env.CAPTURE_HARNESS);

// The audio service is sandboxed and cannot open the stand-in microphone's
// file otherwise; this process loads only the capture page.
app.commandLine.appendSwitch("no-sandbox");
app.commandLine.appendSwitch("use-fake-device-for-media-stream");
app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
app.commandLine.appendSwitch("use-file-for-fake-audio-capture", `${config.fakeAudio}%noloop`);

const result = { pressedAtMs: null, releasedAtMs: null, trackSettings: null, error: null };
let win = null;
let stopSentAt = null;

function finish() {
  fs.writeFileSync(config.outJson, JSON.stringify(result, null, 2));
  app.exit(0);
}

ipcMain.on("capture-ready", async () => {
  const readyAt = Date.now();
  result.trackSettings = await win.webContents.executeJavaScript(
    "activeStream.getAudioTracks()[0].getSettings()",
  );
  setTimeout(() => {
    result.pressedAtMs = Date.now() - readyAt;
    win.webContents.send("start-recording");
  }, config.pressAtMs);
  setTimeout(() => {
    result.releasedAtMs = Date.now() - readyAt;
    stopSentAt = Date.now();
    win.webContents.send("stop-recording", {});
  }, config.releaseAtMs);
  setTimeout(() => {
    result.error = "no recording arrived";
    finish();
  }, config.releaseAtMs + 5000);
});

ipcMain.on("recording-complete", (_event, arrayBuffer) => {
  result.stopToRecordingMs = Date.now() - stopSentAt;
  fs.writeFileSync(config.outWav, Buffer.from(arrayBuffer));
  finish();
});

ipcMain.on("recording-error", (_event, message) => {
  result.error = message;
  finish();
});
ipcMain.on("sound-level", () => {});

app.whenReady().then(() => {
  win = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: path.join(config.captureDir, "capturePreload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.webContents.once("did-finish-load", () => win.webContents.send("set-device", null));
  win.webContents.on("console-message", (_event, _level, message) => console.error(`[capture] ${message}`));
  win.loadFile(path.join(config.captureDir, "captureWindow.html"));
});
