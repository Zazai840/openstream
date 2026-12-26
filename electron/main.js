const {
  app,
  Tray,
  Menu,
  BrowserWindow,
  clipboard,
  dialog,
  globalShortcut,
  ipcMain,
  nativeImage,
  nativeTheme,
  net,
  screen,
  session,
  shell,
  systemPreferences,
} = require("electron");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const { performance } = require("node:perf_hooks");
const { computeOverlayPosition } = require("./overlayPosition");
const { createOverlayFade } = require("./overlay/overlayFade");
const { pointerOverPill } = require("./overlay/overlayHover");
const { LANGUAGE_NAMES } = require("./languages");
const transcriptionHelper = require("./transcriptionHelper");
const { adviseModels } = require("./modelAdvisor");
const { DEFAULT_MODEL_ID, isModelId } = require("./modelCatalog");
const rewriteModelServer = require("./rewriteModelServer");
const { ensureModels, modelsMissing } = require("./modelStore");
const hotkeyHelper = require("./hotkeyHelper");
const accessibilityHelper = require("./accessibilityHelper");
const callHelper = require("./callHelper");
const { createCallCoordinator } = require("./callCoordinator");
const { createCallStore } = require("./callStore");
const { createCallPipeline } = require("./callPipeline");
const { viewOf, markdownOf } = require("./callText");
const { createSummaryModelServer } = require("./summaryModelServer");
const { summariseCall } = require("./callSummary");
const { createSystemAudioProbe } = require("./systemAudioProbe");
const { createPermissionProbe } = require("./permissionProbe");
const { createPermissionWatcher } = require("./permissionWatcher");
const { createDockController } = require("./dockController");
const { createModelStatusReflector, surfaceForMissingModels } = require("./windowFocusRule");
const { createSettingsStore } = require("./settingsStore");
const { createFailureCounter } = require("./failureCounter");
const { createRecordingHistoryStore } = require("./recordingHistoryStore");
const { createPostProcessHook } = require("./postProcessHook");
const { createCrashLogStore } = require("./crashLogStore");
const { createIdleUnloader } = require("./idleUnloader");
const { createMediaPause } = require("./mediaPause");
const { createSoundCues } = require("./soundCues");
const { setBreakSafeApplications, DEFAULT_BREAK_SAFE_BUNDLE_IDS } = require("./breakSafety");
const { createBundleIdReader } = require("./appBundleId");
const { createBreakPlacementHttpAdapter } = require("./breakPlacementHttpAdapter");
const { createLightEditHttpAdapter } = require("./lightEdit");
const { createDictationIntake } = require("./dictationCoordinator");
const { createFileTranscriptionQueue } = require("./fileTranscriptionQueue");
const { createAppNameLookup } = require("./appNames");
const { createVocabularyCache } = require("./vocabularyCache");
const { createHeldResultController } = require("./heldResultController");
const { createPushToTalkCoordinator } = require("./pushToTalkCoordinator");
const { createPushToTalkShortcutController } = require("./pushToTalkShortcutController");
const { createFnShortcutCapture } = require("./shortcutCaptureController");
const { sanitizeWindowBounds, WINDOW_STATE_DEFAULTS } = require("./windowState");
const { evaluatePermissions, SETTINGS_URLS } = require("./permissions");
const { createUpdater, createQuitGate, readBuildInfo } = require("./updater");

// Without this, nothing stops a second `npm start` (or a launch someone
// forgot was already running) from spawning a whole second app: its own
// tray icon, its own push-to-talk overlay stacked on top of the first
// one's, its own hotkey helper racing the first for the same global
// combo, its own model servers. Must be requested before any of that setup
// below ever runs.
if (!app.requestSingleInstanceLock()) {
  console.error("[startup] another OpenStream instance is already running - quitting this one");
  app.quit();
  process.exit(0);
}

// An uncaught exception in the main process pops Electron's default error
// dialog - which, on window close or app teardown, reads to a user as "the
// app crashed" even when nothing important broke. Log the full stack to the
// terminal instead, and only re-raise the dialog for an error that isn't
// part of shutdown. See #294/#295 for the class of teardown race this
// catches; the log line is what a repro needs to pin the next one.
let quitting = false;
app.on("before-quit", () => {
  quitting = true;
});
// Launched from an editor's integrated terminal, closing that editor sends
// the app a signal rather than going through before-quit. Treat it as a
// quit so teardown races don't surface as a crash dialog.
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP"]) {
  process.on(signal, () => {
    quitting = true;
    app.quit();
  });
}
// The installer asks the app to quit for an update with SIGUSR2, which waits for
// a dictation or call recording to end. Not SIGTERM: Electron quits on that by
// itself, whatever a handler here decides.
const requestQuit = createQuitGate({
  isUpdating: () => updater?.state().phase === "updating",
  isBusy: () => dictationActive || dictationsInFlight > 0 || callCoordinator.isRecording(),
  quit: () => {
    quitting = true;
    app.quit();
  },
});
process.on("SIGUSR2", requestQuit);
// #138: the same two handlers above already catch everything worth
// recording - a local, capped log (never sent anywhere) so a crash is
// diagnosable from a bug report instead of just a scrollback that's long
// gone. Lazily constructed on first crash rather than at module load, so
// app.getPath("userData") is never called before it's needed.
let crashLogStore = null;
function getCrashLogStore() {
  if (!crashLogStore) {
    crashLogStore = createCrashLogStore({
      filePath: path.join(app.getPath("userData"), "crash-log.json"),
    });
  }
  return crashLogStore;
}

process.on("uncaughtException", (error) => {
  const stack = error && error.stack ? error.stack : String(error);
  console.error(`[main] uncaught exception${quitting ? " during shutdown" : ""}:\n${stack}`);
  try {
    getCrashLogStore().record({ type: "uncaughtException", message: error && error.message, stack });
  } catch (logError) {
    console.error(`[main] failed to write the crash log: ${logError}`);
  }
  if (!quitting) {
    dialog.showErrorBox("OpenStream hit an unexpected error", stack);
  }
});
process.on("unhandledRejection", (reason) => {
  const stack = reason && reason.stack ? reason.stack : String(reason);
  console.error(`[main] unhandled promise rejection${quitting ? " during shutdown" : ""}:\n${stack}`);
  try {
    getCrashLogStore().record({
      type: "unhandledRejection",
      message: reason && reason.message ? reason.message : String(reason),
      stack,
    });
  } catch (logError) {
    console.error(`[main] failed to write the crash log: ${logError}`);
  }
});

const isDev = process.env.NODE_ENV === "development";
const { DEV_POLICY } = require("./contentSecurityPolicy");
const { isSamePage, isTrustedSender } = require("./windowSecurity");

function handleFromWindow(channel, listener) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!isTrustedSender(event, win)) throw new Error(`blocked ${channel} from an untrusted sender`);
    return listener(event, ...args);
  });
}

// Dev serves the page over http, where a header is the only place for the
// policy. The packaged page is a file: load and carries its policy as a meta
// tag in index.html.
function installContentSecurityPolicy() {
  if (!isDev) return;
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        "Content-Security-Policy": [DEV_POLICY],
      },
    });
  });
}

// No window in this app ever navigates away from its bundled page or opens a
// child window. Anything attempting either is a bug or a compromised
// renderer - block both. External links (there are none in the UI today) go
// through shell.openExternal explicitly, never window.open.
function hardenWindow(contents) {
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-navigate", (event, url) => {
    if (!isSamePage(contents.getURL(), url)) {
      event.preventDefault();
      console.error(`[security] blocked navigation to ${url}`);
    }
  });
}

const TRAY_ICON_FILES = {
  idle: "iconTemplate.png",
  recording: "icon-recording.png",
  transcribing: "icon-transcribing.png",
};

let tray = null;
let win = null;
// Menu bar always; Dock icon only while `win` exists. Starts hidden, here at
// module load, so a background launch never flashes a Dock icon.
const dockController = createDockController({
  dock: app.dock,
  isWindowOpen: () => Boolean(win),
});
if (process.platform === "darwin") dockController.hideNow();
let trayIcons = null;
let trayState = "idle";
let captureWin = null;
let overlayWin = null;
let hotkeyStarted = false;
// #249: the hotkey arms once the capture window is up and transcription has
// been started. It does not wait for the rewrite model's download.
let captureReady = false;
let modelsReady = false;
// The rewrite model (break placement and the light edit) is optional - both
// fall back to the rules text without it - so it is downloaded in the
// background and its server starts only once the weights are in place.
let rewriteModelReady = false;
let retryModelDownload = () => {};
let settingsStore = null;
// #257: set up once the settings store exists (in the startup block).
let idleUnloader = null;
// #136: set up once, in the startup block, same as settingsStore.
let recordingHistoryStore = null;
let pushToTalkShortcut = null;
let shortcutCaptureSender = null;
// Chromium does not reliably deliver a standalone Fn keydown. A one-shot
// native helper listens for its flagsChanged transition only while Settings
// is waiting for a new shortcut.
const fnShortcutCapture = createFnShortcutCapture({
  onCaptured: (shortcut) => {
    const sender = shortcutCaptureSender;
    shortcutCaptureSender = null;
    if (!sender || sender.isDestroyed()) return;
    try {
      sender.send("settings:shortcut-captured", shortcut);
    } catch (error) {
      console.error(`[hotkey-helper] Fn shortcut capture could not notify settings: ${error.message}`);
    }
  },
  onDiagnostic: (message) => console.error(`[hotkey-helper] ${message}`),
});
// #204: the Swift transcription helper is itself the adapter - it exposes
// transcribe(wavBuffer, prompt) over its stdio protocol.
const transcription = transcriptionHelper;
const breakPlacement = createBreakPlacementHttpAdapter({
  chatCompletionsUrl: rewriteModelServer.chatCompletionsUrl,
  apiKey: rewriteModelServer.apiKey,
  // Qwen3 1.7B took 0.3-0.6 s for 3-9 sentences and 1.1 s for 13 on a laptop;
  // the adapter's 300 ms default timed out on most dictations.
  requestTimeoutMs: 1500,
});
const lightEdit = createLightEditHttpAdapter({
  chatCompletionsUrl: rewriteModelServer.chatCompletionsUrl,
  apiKey: rewriteModelServer.apiKey,
});
const vocabulary = createVocabularyCache();
// #256: short sounds at the edges of a dictation. Each call is gated on the
// setting at its call site and is a no-op otherwise.
const soundCues = createSoundCues();

const failureCounter = createFailureCounter({
  isEnabled: () => settingsStore?.get().countFailedPresses,
  fetch: (url, options) => net.fetch(url, options),
  onDiagnostic: (message) => console.log(`[failure-counter] ${message}`),
});

// #136: the frontmost app for the dictation currently being processed, so a
// history entry can say where the text was headed. Read via the
// "context.bundleId" diagnostic rather than threaded through the coordinator's
// return value, since the coordinator's job is delivery, not recall. Cleared
// at the start of each dictation (see transcribeAndPrint) so a context-detect
// failure never leaves a previous dictation's app on a new entry.
let lastDictationBundleId = null;

function recordDictationDiagnostic(name, value) {
  console.log(`[dictation] ${name}: ${JSON.stringify(value)}`);
  if (name === "context.bundleId") lastDictationBundleId = value;
}

// #265: pause Music / Spotify for the duration of a recording. Gated on the
// setting at each call site; a no-op when the setting is off.
const mediaPause = createMediaPause({ onDiagnostic: recordDictationDiagnostic });

// #256: true when the user has turned sound cues on.
function soundCuesEnabled() {
  return Boolean(settingsStore && settingsStore.get().soundCues);
}

// #259: reads the configured script path fresh on every dictation, same
// reasoning as corrections/language below - a change in Settings applies
// to the very next utterance, no restart needed.
const postProcessHook = createPostProcessHook({
  getScriptPath: () => (settingsStore ? settingsStore.get().postProcessScriptPath : null),
});

const dictationIntake = createDictationIntake({
  transcription,
  contextDetection: accessibilityHelper,
  breakPlacement,
  lightEdit,
  delivery: accessibilityHelper,
  vocabulary,
  // #321: the user's term-correction table, read fresh from settings on every
  // dictation so an edit takes effect on the next utterance.
  corrections: { getEntries: () => (settingsStore ? settingsStore.get().termCorrections : []) },
  // #252: the transcription input language, same fresh read.
  language: { get: () => (settingsStore ? settingsStore.get().inputLanguage : "en") },
  postProcess: postProcessHook,
  onDiagnostic: recordDictationDiagnostic,
});

// File and call transcription can start while the models are parked and can
// outlast the idle timer: wake the helper, keep it loaded for the whole job,
// and fail the job rather than wait forever on a model that never loads.
async function withModelsAwake(job) {
  const release = idleUnloader ? idleUnloader.hold() : () => {};
  let timer;
  try {
    const giveUp = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("the transcription model is not ready")), 2 * 60 * 1000);
    });
    await Promise.race([transcriptionHelper.whenReady(), giveUp]);
    return await job();
  } finally {
    clearTimeout(timer);
    release();
  }
}

// #253: drop-a-file transcription, a second entry point onto the same
// resident transcription-helper. See fileTranscriptionQueue.js for why a
// long file job can transiently delay a concurrent live dictation - a
// known tradeoff, not something worked around here.
const fileTranscriptionQueue = createFileTranscriptionQueue({
  transcription: {
    transcribeFile: (file, language) => withModelsAwake(() => transcriptionHelper.transcribeFile(file, language)),
  },
  language: { get: () => (settingsStore ? settingsStore.get().inputLanguage : "en") },
  onChange: (jobs) => {
    if (win && !win.isDestroyed()) win.webContents.send("file-transcription:queue", jobs);
  },
});

// #355: which app was frontmost when the key went down, read the same way
// (async, never delays recording). dictationIntake compares this against
// the app it finds frontmost once the transcript is ready, and holds
// rather than deliver into a different app than the one dictation started
// in - a keystroke or paste can be destructive there even when the words
// themselves are innocent.
let pendingFrontmostAtRecordStart = null;
// A recording is only delivered 200 ms after its key-up (capture.js's tail),
// so a quick second press can start before the first recording arrives. Each
// recording therefore owns the reads taken at its own key-down, found again
// by the id that travels with it through stop-recording and back.
const recordingPresses = new Map();
let nextPressId = 1;
let currentPressId = null;
const MAX_UNCLAIMED_PRESSES = 8;

// The desktop window is only ever opened from an explicit user action -
// the tray item, a Dock-icon click (the `activate` handler), a second
// launch attempt, or first run. NOTHING in the dictation pipeline
// (dictationCoordinator, transcribeAndPrint, any capture/hotkey callback)
// may call this, win.show(), win.focus() or app.focus(): raising or
// focusing the window mid-dictation would steal focus from the app the
// user is dictating into. See issue #208 and AGENTS.md.
// Window ground per appearance - keep in step with --ground in src/index.css.
function paperGround() {
  return nativeTheme.shouldUseDarkColors ? "#181715" : "#F4F1EA";
}

function createWindow() {
  if (win) {
    void dockController.windowOpened();
    win.show();
    win.focus();
    return;
  }
  void dockController.windowOpened();

  const display = screen.getPrimaryDisplay();
  const saved = settingsStore ? settingsStore.get().windowBounds : null;
  const bounds = sanitizeWindowBounds(saved, display.workArea);

  win = new BrowserWindow({
    ...bounds,
    minWidth: WINDOW_STATE_DEFAULTS.minWidth,
    minHeight: WINDOW_STATE_DEFAULTS.minHeight,
    show: false,
    // Traffic lights inset into a full-height content view - the shell
    // paints its own toolbar strip behind them (issue #211).
    titleBarStyle: "hiddenInset",
    title: "OpenStream",
    // Paper theme: a solid ground that follows the Mac's light/dark
    // setting (themeSource stays "system"); the CSS paints the same colour,
    // this one only prevents a flash before it loads.
    backgroundColor: paperGround(),
    webPreferences: {
      preload: path.join(__dirname, "preload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  hardenWindow(win.webContents);

  // The watcher may be on its slow timer; a window that just opened wants the
  // current state and the fast cadence now.
  void permissionWatcher.wake();

  if (isDev) {
    win.loadURL("http://localhost:5173");
  } else {
    win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }

  win.once("ready-to-show", () => {
    win.show();
    // A menu-bar app switched to a regular one at runtime is not frontmost by
    // itself; without this the window opens behind the app the user was in.
    // Only reachable from createWindow, i.e. an explicit user action.
    app.focus({ steal: true });
  });

  // Restyle only: repaint the ground when the Mac switches light/dark.
  // Never show or focus the window here (AGENTS.md invariant).
  const syncGround = () => {
    if (win && !win.isDestroyed()) win.setBackgroundColor(paperGround());
  };
  nativeTheme.on("updated", syncGround);
  win.once("closed", () => nativeTheme.removeListener("updated", syncGround));

  // Remember size and position, debounced so a drag doesn't hammer the
  // settings file. Not saved while maximised/minimised - getBounds()
  // would record the wrong rectangle.
  const persistBounds = () => {
    if (!win || win.isDestroyed() || win.isMinimized() || win.isMaximized()) return;
    if (settingsStore) settingsStore.setWindowBounds(win.getBounds());
  };
  let boundsTimer = null;
  const scheduleBoundsPersist = () => {
    clearTimeout(boundsTimer);
    boundsTimer = setTimeout(persistBounds, 400);
  };
  win.on("resize", scheduleBoundsPersist);
  win.on("move", scheduleBoundsPersist);

  win.on("close", () => {
    clearTimeout(boundsTimer);
    persistBounds();
  });
  const windowContents = win.webContents;
  win.on("closed", () => {
    if (shortcutCaptureSender === windowContents) {
      shortcutCaptureSender = null;
      fnShortcutCapture.stop();
    }
    // Reading win.webContents here throws "Object has been destroyed" - the
    // window is already gone by "closed". createWindow() only ever has one
    // win at a time and nothing else reassigns it, so just clear it.
    win = null;
    dockController.windowClosed();
  });
}

// Opens the window and asks the renderer to show a particular page. The
// navigate message is sent once the page is loaded, and the shell also
// re-reads it on mount, so this works whether the window already existed
// or was just created.
function openWindowTo(page) {
  const wasOpen = Boolean(win);
  createWindow();
  if (!win) return;
  if (wasOpen && win.webContents) {
    win.webContents.send("navigate", page);
  } else {
    win.webContents.once("did-finish-load", () => win.webContents.send("navigate", page));
  }
}

// #249: model-download progress for the onboarding window. Latched so the
// window can re-read the last value when it (or the page) mounts mid-run.
let lastSetupProgress = null;
function sendSetupProgress(progress) {
  lastSetupProgress = progress;
  if (win && !win.isDestroyed()) {
    if (win.webContents.isLoading()) {
      win.webContents.once("did-finish-load", () => win.webContents.send("setup-progress", progress));
    } else {
      win.webContents.send("setup-progress", progress);
    }
  }
}

// The hotkey arms once both the capture window is ready and transcription is
// started; the optional rewrite model downloads in the background.
function maybeStartHotkey() {
  if (hotkeyStarted || !captureReady || !modelsReady || !pushToTalkShortcut) return;
  hotkeyStarted = true;
  void pushToTalkShortcut.start().catch((error) => {
    console.error("[hotkey-helper] active shortcut could not start:", error.message);
  });
}

// The app menu shows while the window is open and the Dock icon is up (issue
// #209). It's also what makes
// Cmd-C / Cmd-V / Cmd-A work in the window's text fields - those only
// fire on macOS when the application menu carries the matching roles.
// App + Edit + Window, no File menu (there are no documents).
function createApplicationMenu() {
  app.setAboutPanelOptions({
    applicationName: "OpenStream",
    applicationVersion: app.getVersion(),
    // #288: "Beta release" sits on the copyright line, right under the
    // version - the version metadata itself is left untouched.
    copyright: "Beta release. Local-first voice dictation. MIT (app). Models keep their own licences (Parakeet CC-BY-4.0, Qwen3 Apache-2.0); see THIRD_PARTY_NOTICES.md in the app's Resources folder. Telemetry: only an opt-in count of failed dictations.",
  });

  const template = [
    {
      label: "OpenStream",
      submenu: [
        { role: "about" },
        { type: "separator" },
        { label: "Settings…", accelerator: "CmdOrCtrl+,", click: () => openWindowTo("settings") },
        { type: "separator" },
        { role: "hide" },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit" },
      ],
    },
    {
      label: "Edit",
      submenu: [
        { role: "undo" },
        { role: "redo" },
        { type: "separator" },
        { role: "cut" },
        { role: "copy" },
        { role: "paste" },
        { role: "selectAll" },
      ],
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "zoom" }, { role: "close" }],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// #137: the device capture.js opens on the next press - see its onSetDevice
// comment. Pushed once right after load (the renderer's deterministic start
// signal), then again on every settings change so a device picked mid-session
// takes effect without an app restart.
function pushMicrophoneDevice() {
  if (!captureWin || captureWin.isDestroyed()) return;
  captureWin.webContents.send("set-device", settingsStore ? settingsStore.get().microphoneDeviceId : null);
}

function createCaptureWindow() {
  captureWin = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: path.join(__dirname, "capture", "capturePreload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  hardenWindow(captureWin.webContents);
  captureWin.webContents.once("did-finish-load", pushMicrophoneDevice);
  captureWin.loadFile(path.join(__dirname, "capture", "captureWindow.html"));
  if (settingsStore) settingsStore.onChange(pushMicrophoneDevice);
}

// The resting size for the recording/transcribing pill - named so
// hideHeldResult() below can't drift from createOverlayWindow's initial
// size the way it did once already (merge artifact: it briefly resized
// back to the pre-redesign 180x52 instead of this).
const OVERLAY_RESTING_SIZE = [172, 44];
// A one-line message ("Copied", "Couldn't transcribe that") needs more room
// than the waveform pill; the longest one is about 50 characters.
const OVERLAY_MESSAGE_SIZE = [380, 44];
// "✓ 12 words in Mail": the longest app names run to about 25 characters.
const OVERLAY_LANDED_SIZE = [260, 44];
const LANDED_SHOWN_MS = 1800;

function resizeOverlay([width, height]) {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  const [currentWidth, currentHeight] = overlayWin.getSize();
  if (currentWidth !== width || currentHeight !== height) overlayWin.setSize(width, height, false);
}

// The pill never takes clicks. While recording, main polls the cursor so the
// pill can show a cancel cross on hover; the window accepts clicks only while
// the pointer is over that cross (see overlay/overlayHover.js).
const HOVER_POLL_MS = 50;
let hoverTimer = null;
let hoverState = { over: false, overCancel: false };

function pollOverlayHover() {
  if (!overlayWin || overlayWin.isDestroyed() || !overlayWin.isVisible()) return;
  const next = pointerOverPill(screen.getCursorScreenPoint(), overlayWin.getBounds());
  if (next.over !== hoverState.over) overlayWin.webContents.send("overlay-hover", next.over);
  if (next.overCancel !== hoverState.overCancel) overlayWin.setIgnoreMouseEvents(!next.overCancel);
  hoverState = next;
}

function trackOverlayHover(on) {
  if (hoverTimer) clearInterval(hoverTimer);
  hoverTimer = null;
  hoverState = { over: false, overCancel: false };
  if (!overlayWin || overlayWin.isDestroyed()) return;
  overlayWin.setIgnoreMouseEvents(true);
  if (on) hoverTimer = setInterval(pollOverlayHover, HOVER_POLL_MS);
}

const overlayFade = createOverlayFade({
  sendLeaving() {
    if (overlayWin && !overlayWin.isDestroyed()) overlayWin.webContents.send("overlay-leaving");
  },
  hide() {
    if (overlayWin && !overlayWin.isDestroyed()) overlayWin.hide();
  },
});

function createOverlayWindow() {
  overlayWin = new BrowserWindow({
    width: OVERLAY_RESTING_SIZE[0],
    height: OVERLAY_RESTING_SIZE[1],
    show: false,
    frame: false,
    transparent: true,
    // Transparent so the native vibrancy material and the rounded corners
    // show. Glass covers the pill and its one-line messages; the held-text
    // panel is solid, so showHeldResult() turns the material off.
    roundedCorners: true,
    hasShadow: true,
    // "popover" follows the Mac's light/dark appearance. "hud" is always dark,
    // which under a light Paper tint read as a muddy grey slab in light mode.
    vibrancy: "popover",
    // "follow-window" renders the dim inactive look for a window that is
    // only ever shown with showInactive().
    visualEffectState: "active",
    resizable: false,
    focusable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    webPreferences: {
      preload: path.join(__dirname, "overlay", "overlayPreload.js"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  trackOverlayHover(false);
  overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  // Passing vibrancy to the constructor alone has been unreliable for a
  // frameless transparent window (it was reapplied here in the original
  // glass overlay, 38ae2ed), so apply it again once the native window exists.
  overlayWin.setVibrancy("popover");
  hardenWindow(overlayWin.webContents);
  overlayWin.loadFile(path.join(__dirname, "overlay", "overlay.html"));
}

function showHeldResult(text) {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  heldShowing = true;
  overlayFade.cancel();
  overlayWin.setVibrancy(null);
  overlayWin.setFocusable(true);
  overlayWin.setIgnoreMouseEvents(false);
  overlayWin.setSize(432, 264, true);
  // The panel is taller than the strip it replaces, so it is placed again
  // rather than left growing off the screen edge.
  positionOverlay();
  overlayWin.webContents.send("held-result", text);
  overlayWin.showInactive();
}

function hideHeldResult() {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  heldShowing = false;
  overlayFade.cancel();
  overlayWin.hide();
  trackOverlayHover(false);
  overlayWin.setFocusable(false);
  overlayWin.setVibrancy("popover");
  overlayWin.setSize(...OVERLAY_RESTING_SIZE, false);
  if (!dictationActive) callCoordinator.overlayFree();
}

const heldResultController = createHeldResultController({
  showHeldResult,
  hideHeldResult,
  writeClipboard: (text) => clipboard.writeText(text),
});

// Calls: the prompt and the Stop pill live in the dictation overlay window,
// shown inactive like every other state so the app the user is in keeps focus.
// Only the clicks on its buttons reach the window.
const CALL_PILL_SIZE = [432, 40];
let heldShowing = false;
// The landed tick is on screen, or about to be: a call that starts now waits
// and comes back through overlayFree when the tick's idle runs.
let landedShowing = false;
let dictationActive = false;
// A second press can start while the first is still being transcribed, and the
// first then reports "idle": this counts what dictationActive alone misses.
let dictationsInFlight = 0;
let callPillPriorApp = null;

// The app to hand focus back to is the one the user was last in, read while
// a call pill is up: by the time Stop is pressed it can be a different app
// from the one at the prompt. OpenStream itself (what a click makes
// frontmost) never replaces a reading.
const PRIOR_APP_POLL_MS = 2000;
let priorAppTimer = null;

function readPriorApp() {
  const previous = callPillPriorApp;
  callPillPriorApp = accessibilityHelper
    .getFocusContext()
    .then((context) => context.bundleId)
    .catch(() => null)
    .then((bundleId) =>
      !bundleId || bundleId === "com.openstream.app" || bundleId === "com.github.Electron" ? previous : bundleId,
    );
}

function trackPriorApp() {
  readPriorApp();
  if (priorAppTimer) return;
  priorAppTimer = setInterval(() => {
    if (!callCoordinator.isShowingPill()) {
      clearInterval(priorAppTimer);
      priorAppTimer = null;
      return;
    }
    readPriorApp();
  }, PRIOR_APP_POLL_MS);
}

function showCallPill(mode, details) {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  trackPriorApp();
  overlayFade.cancel();
  trackOverlayHover(false);
  overlayWin.setIgnoreMouseEvents(false);
  resizeOverlay(CALL_PILL_SIZE);
  positionOverlay();
  overlayWin.webContents.send("call-pill", { mode, ...details });
  overlayWin.showInactive();
}

function hideCallPill() {
  trackOverlayHover(false);
  if (overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()) overlayFade.leave();
}

function newCallRecordingDir(startedAt) {
  const stamp = new Date(startedAt).toISOString().replace(/[:.]/g, "-");
  return path.join(app.getPath("userData"), "calls", stamp);
}

const callCoordinator = createCallCoordinator({
  helper: callHelper,
  ui: {
    showPrompt: ({ name }) => showCallPill("prompt", { name }),
    showRecording: ({ name, micOnly }) => showCallPill("recording", { name, micOnly }),
    showMessage: (text) => showOverlayMessage(text),
    hide: hideCallPill,
  },
  isDetectionEnabled: () => Boolean(settingsStore && settingsStore.get().detectCalls),
  isOverlayBusy: () => dictationActive || heldShowing || landedShowing,
  newRecordingDir: newCallRecordingDir,
  writeMetadata: (record) =>
    fs.writeFileSync(path.join(path.dirname(record.micPath), "call.json"), JSON.stringify(record, null, 2)),
  onRecorded: (record) => {
    console.log(`[calls] recorded ${path.dirname(record.micPath)} (${record.endedBy})`);
    void callPipeline?.add(record);
  },
});

// After a call: speaker transcript, delete the audio, summary. Created at
// launch, when userData is known; no call can be recorded before then.
let callStore = null;
let callPipeline = null;
const summaryModelServer = createSummaryModelServer();

function callViews() {
  return callStore.list().map((call) => ({ ...viewOf(call), downloadPercent: callPipeline.downloadPercent(call.id) }));
}

function sendCalls() {
  if (win && !win.isDestroyed()) win.webContents.send("calls:changed", callViews());
}

function startCallPipeline() {
  callStore = createCallStore({ dir: path.join(app.getPath("userData"), "calls") });
  callPipeline = createCallPipeline({
    store: callStore,
    transcribeCall: ({ micPath, callPath }) =>
      withModelsAwake(() =>
        transcriptionHelper.transcribeCall({ micPath, callPath, language: settingsStore.get().inputLanguage }),
      ),
    transcribeFile: (file) =>
      withModelsAwake(() => transcriptionHelper.transcribeFile(file, settingsStore.get().inputLanguage)),
    summarise: (turns, { onProgress }) =>
      summaryModelServer.run((complete) => summariseCall({ turns, complete }), { onProgress }),
    onChange: sendCalls,
  });
  callPipeline.recover();
}
callHelper.onCallStarted((call) => callCoordinator.onCallStarted(call));
callHelper.onCallEnded(() => callCoordinator.onCallEnded());
callHelper.onRecordingStopped((result) => callCoordinator.onRecordingStopped(result));

// Fired on push-to-talk key-down.
function beginPushToTalk() {
  // #257: a key-down means the user is back. Reload the servers first if
  // they were parked, then restart the idle countdown.
  if (idleUnloader) idleUnloader.noteActivity();
  // #355: async, never delays
  // recording, and just gives dictation a "before" snapshot to compare
  // against once the transcript is ready.
  pendingFrontmostAtRecordStart = accessibilityHelper
    .getFocusContext()
    .then((context) => context.bundleId)
    .catch(() => null);
  pushToTalkCoordinator.keyDown();
}

async function handleCompletedRecording(wavBuffer, timing) {
  const press = recordingPresses.get(timing?.pressId) || {};
  recordingPresses.delete(timing?.pressId);
  const recordStartBundleId = press.frontmostRead ? await press.frontmostRead : null;

  dictationsInFlight += 1;
  try {
    return await transcribeAndPrint(wavBuffer, timing, recordStartBundleId, press);
  } finally {
    dictationsInFlight -= 1;
    // #257: dictation is done - restart the idle countdown from now, not
    // from when the key went down.
    if (idleUnloader) idleUnloader.noteActivity();
  }
}

function showOverlayMessage(text) {
  setTrayState("idle");
  if (!overlayWin || overlayWin.isDestroyed()) return;
  overlayFade.cancel();
  trackOverlayHover(false);
  resizeOverlay(OVERLAY_MESSAGE_SIZE);
  positionOverlay();
  overlayWin.webContents.send("voice-edit-message", text);
  overlayWin.showInactive();
  scheduleOverlayIdle(2000);
}

// The timer behind a message or a landed tick. Any newer overlay state
// cancels it, so a message from the last dictation cannot end the next one.
let overlayIdleTimer = null;
function scheduleOverlayIdle(ms) {
  clearTimeout(overlayIdleTimer);
  overlayIdleTimer = setTimeout(() => setUserVisibleState("idle"), ms);
}

// The text went in: say how many words and into which app. This is the idle
// state plus a short confirmation; it never shows or focuses the window.
async function showLanded(text, bundleId) {
  const words = text.trim() ? text.trim().split(/\s+/).length : 0;
  notifyWindowState("idle");
  dictationActive = false;
  setTrayState("idle");
  trackOverlayHover(false);
  if (!overlayWin || overlayWin.isDestroyed()) return;
  landedShowing = true;
  // A waiting call prompt gets the overlay back when the idle after the tick
  // runs; offering it now would be drawn over by the tick.
  const epoch = ++overlayEpoch;
  let app = null;
  if (bundleId) {
    // A cold Spotlight lookup can take seconds; the tick is worth more on time.
    const names = await Promise.race([
      appNameLookup.lookup([bundleId]),
      new Promise((resolve) => setTimeout(() => resolve({}), 400)),
    ]);
    app = names[bundleId] ?? null;
  }
  if (epoch !== overlayEpoch || !overlayWin || overlayWin.isDestroyed()) return;
  overlayFade.cancel();
  resizeOverlay(OVERLAY_LANDED_SIZE);
  positionOverlay();
  overlayWin.webContents.send("dictation-landed", { words, app });
  overlayWin.showInactive();
  scheduleOverlayIdle(LANDED_SHOWN_MS);
}

// #255: when the option is on, every finished dictation also goes on the
// clipboard, so a paste that doesn't land is still recoverable with Cmd+V.
// Runs after delivery, so it deliberately overwrites the clipboard the
// injection engine may have borrowed and restored.
function maybeCopyTranscript(text) {
  if (!text || !settingsStore || !settingsStore.get().copyTranscriptToClipboard) return;
  try {
    clipboard.writeText(text);
    console.log("[dictation] transcript copied to the clipboard");
  } catch (error) {
    console.error("[dictation] could not copy the transcript:", error);
  }
}

async function transcribeAndPrint(wavBuffer, timing, recordStartBundleId, press) {
  lastDictationBundleId = null;
  let result;
  try {
    result = await dictationIntake.complete(wavBuffer, recordStartBundleId);
  } catch (error) {
    console.error("[dictation] unexpected intake failure:", error);
    failureCounter.count("app-error", press);
    setUserVisibleState("idle");
    return;
  }
  failureCounter.countResult(result, press);

  // #227: one greppable line per dictation, so a single failed attempt on a
  // real Mac names the stage that failed without piecing the diagnostics
  // together by hand.
  const summary = [`[dictation] outcome: ${result.status}`];
  if (result.stage) summary.push(`stage=${result.stage}`);
  if (result.reason) summary.push(`reason=${JSON.stringify(result.reason)}`);
  console.log(summary.join(" "));

  if (result.status === "delivered") {
    console.log(`[dictation] ${result.text}`);
    console.log("[dictation] inserted through accessibility");
    maybeCopyTranscript(result.text);
    recordingHistoryStore?.record({
      text: result.text,
      original: result.original,
      delivered: true,
      bundleId: lastDictationBundleId,
    });
    if (soundCuesEnabled()) soundCues.textDelivered();
    if (Number.isFinite(timing?.releasedAtMs)) {
      const latencyMs = performance.now() - timing.releasedAtMs;
      const budgetResult = latencyMs < 1000 ? "within" : "over";
      console.log(`[dictation] release-to-insertion: ${latencyMs.toFixed(1)}ms (${budgetResult} 1000ms budget)`);
    }
    void showLanded(result.text, lastDictationBundleId);
  } else if (result.status === "held") {
    console.log(`[dictation] injection held: ${result.reason}`);
    recordingHistoryStore?.record({
      text: result.text,
      original: result.original,
      delivered: false,
      bundleId: lastDictationBundleId,
      reason: result.reason,
    });
    if (soundCuesEnabled()) soundCues.dictationHeld();
    setUserVisibleState("held", { text: result.text, reason: result.reason, startApp: recordStartBundleId });
  } else if (result.status === "failed") {
    console.error(`[dictation] ${result.stage} failed: ${result.reason}`);
    // #254: don't drop to idle in silence - a failed transcription looks
    // exactly like a dead hotkey otherwise. Say which stage broke.
    // #421: the one transcription failure with a genuinely different,
    // actionable cause - a file transcription tying up the resident model -
    // gets its own message rather than the generic one.
    const busyWithFile = typeof result.reason === "string" && result.reason.includes("busy transcribing a file");
    showOverlayMessage(
      busyWithFile
        ? "A file’s still transcribing — try again in a moment"
        : result.stage === "transcription"
          ? "Couldn’t transcribe that"
          : "That didn’t go through",
    );
  } else if (result.status === "no-speech") {
    console.log("[dictation] (no speech detected)");
    setUserVisibleState("idle");
  } else if (result.status === "empty") {
    console.log("[dictation] no audio captured, skipping");
    setUserVisibleState("idle");
  }
}

// #134: Escape aborts a recording in progress. Registered only while
// recording (a few seconds), so it isn't hijacking Escape from the app
// the user is dictating into the rest of the time - and during a
// dictation, an Escape press means "cancel this", not something in that
// app the user is deliberately not touching.
function armCancelShortcut() {
  const registered = globalShortcut.register("Escape", () => pushToTalkCoordinator.cancel());
  if (!registered) console.error("[dictation] couldn't register Escape to cancel - Escape won't abort a recording");
}
function disarmCancelShortcut() {
  globalShortcut.unregister("Escape");
}

const pushToTalkCoordinator = createPushToTalkCoordinator({
  startCapture() {
    if (!captureWin) return;
    currentPressId = nextPressId++;
    recordingPresses.set(currentPressId, {
      frontmostRead: pendingFrontmostAtRecordStart,
    });
    pendingFrontmostAtRecordStart = null;
    // A recording that never arrives (capture error) must not pile up reads.
    if (recordingPresses.size > MAX_UNCLAIMED_PRESSES) recordingPresses.delete(recordingPresses.keys().next().value);
    captureWin.webContents.send("start-recording");
    armCancelShortcut();
    // #265: fire-and-forget - the osascript round-trip must not delay the
    // recording, and a slow pause just means the first fraction of a second
    // still has music in it.
    if (settingsStore && settingsStore.get().pauseMediaWhileRecording) {
      void mediaPause.pauseForRecording();
    }
    console.log("[dictation] recording - release the hotkey to stop, Escape to cancel");
  },
  stopCapture(timing) {
    disarmCancelShortcut();
    void mediaPause.resumeAfterRecording();
    if (!captureWin) return;
    captureWin.webContents.send("stop-recording", { ...timing, pressId: currentPressId });
  },
  cancelCapture() {
    const press = recordingPresses.get(currentPressId);
    if (press) failureCounter.count("cancelled", press);
    recordingPresses.delete(currentPressId);
    disarmCancelShortcut();
    void mediaPause.resumeAfterRecording();
    if (captureWin) captureWin.webContents.send("cancel-recording");
    console.log("[dictation] cancelled");
  },
  setUserVisibleState,
  onStuckRecording() {
    // See #140/pushToTalkCoordinator.js: this fires only when keyUp never
    // arrived for a whole recording. Previously that left `recording` stuck
    // true forever with no signal at all - every press after it silently
    // did nothing. Logging it is the diagnostic #140 needs to confirm
    // whether this is what's actually happening in the field.
    console.error("[dictation] keyUp never arrived - force-stopped after the safety timeout (see #140)");
  },
});

function loadTrayIcons() {
  trayIcons = {};
  for (const [state, file] of Object.entries(TRAY_ICON_FILES)) {
    trayIcons[state] = nativeImage.createFromPath(path.join(__dirname, "icons", file));
  }
}

let permissionsBlocked = false;
// #254: the roles (transcription / rewrite) whose server is crash-looping.
const failedModels = new Set();

function setTrayState(state) {
  if (!trayIcons[state]) {
    throw new Error(`Unknown tray state: ${state}`);
  }
  trayState = state;
  tray.setImage(trayIcons[state]);
  const base = state === "idle" ? "OpenStream" : `OpenStream — ${state}`;
  const note = permissionsBlocked
    ? " (permissions needed)"
    : failedModels.size > 0
      ? " (model not running)"
      : "";
  tray.setToolTip(`${base}${note}`);
}

// #47: reflected in the tray tooltip so a degraded app is visible without
// the window open. No separate warning icon yet.
function updateTrayForPermissions(verdict) {
  permissionsBlocked = !verdict.ok;
  if (tray) setTrayState(trayState);
}

// #254: a model server entering / leaving its crash-looped state. Update the
// tray, and push a health refresh to the window so the System panel reacts
// immediately rather than on its next poll.
const reflectModelStatus = createModelStatusReflector({
  failedModels,
  refreshTray: () => { if (tray) setTrayState(trayState); },
  notifyWindow: (channel) => { if (win && !win.isDestroyed()) win.webContents.send(channel); },
  log: (line) => console.error(line),
});

// Positioned fresh on every show, not once at creation, so it follows
// whichever display the user is actually on - #116. Bottom-centre by
// default (where macOS's own dictation HUD sits), or the edge / corner the
// user picked in Settings (#256).
function positionOverlay() {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const [width, height] = overlayWin.getSize();
  const position = settingsStore ? settingsStore.get().overlayPosition : undefined;
  const { x, y } = computeOverlayPosition(display.workArea, width, height, position);
  overlayWin.setPosition(x, y);
}

// The desktop window's Home page reflects live dictation activity. It only
// needs the coarse state - recording / transcribing / idle - not the
// overlay's fuller vocabulary ("editing", "held").
function notifyWindowState(rawState) {
  if (!win || win.isDestroyed()) return;
  const state =
    rawState === "recording"
      ? "recording"
      : rawState === "transcribing" || rawState === "editing"
        ? "transcribing"
        : "idle";
  win.webContents.send("dictation-state", state);
}

let overlayEpoch = 0;
function setUserVisibleState(state, details) {
  overlayEpoch++;
  landedShowing = false;
  clearTimeout(overlayIdleTimer);
  notifyWindowState(state);
  dictationActive = state === "recording" || state === "transcribing";
  if (dictationActive || state === "held") callCoordinator.overlayTaken();
  if (state === "held") {
    setTrayState("idle");
    heldResultController.hold(details.text, details.startApp);
    return;
  }

  setTrayState(state);
  if (!overlayWin || overlayWin.isDestroyed()) return;

  // After the key is released the pill stays up, saying "Writing…",
  // until the text lands or the result is held (it never takes focus).
  if (state === "recording" || state === "transcribing") {
    overlayFade.cancel();
    if (state === "recording") {
      heldResultController.dismiss();
      resizeOverlay(OVERLAY_RESTING_SIZE);
      positionOverlay();
    }
    // The cross exists only while recording: that is the one phase the
    // pipeline can cancel (the same as Escape).
    trackOverlayHover(state === "recording");
    overlayWin.webContents.send("dictation-state", state);
    overlayWin.showInactive();
  } else {
    // The renderer keeps what it shows while it fades, so it is told to
    // leave rather than switched to an "idle" look.
    trackOverlayHover(false);
    // A call prompt or Stop pill that was waiting for the overlay takes it
    // back instead of fading out.
    if (callCoordinator.overlayFree()) return;
    if (overlayWin.isVisible()) overlayFade.leave();
  }
}

// #403: a short curated list for the tray, not all 28 - this is a quick
// switch for someone who changes language mid-session more often than
// they'd open Settings for, not a replacement for the full picker there.
const TRAY_QUICK_LANGUAGES = ["auto", "en", "es", "fr", "de"];

// The update check, set up at launch. It only ever rebuilds the tray menu and
// tells an already open window; opening the window takes a click on the item.
let updater = null;
const UPDATE_CHECK_MS = 6 * 60 * 60 * 1000;

function updateMenuItems() {
  const state = updater?.state();
  if (!state || state.phase === "idle") return [];
  const open = () => openWindowTo("home");
  const count = state.total === 1 ? "1 change" : `${state.total} changes`;
  const item =
    state.phase === "available"
      ? { label: `Update OpenStream… (${state.total ? count : state.version})`, click: open }
      : state.phase === "updating"
        ? { label: state.step ? `Updating… step ${state.step} of ${state.steps}` : "Updating…", enabled: false }
        : { label: "Update didn’t finish — details…", click: open };
  return [item, { type: "separator" }];
}

function startUpdateCheck() {
  updater = createUpdater({
    buildInfo: readBuildInfo(process.resourcesPath),
    currentVersion: app.getVersion(),
    fetch: (url, options) => net.fetch(url, options),
    // Resources -> Contents -> OpenStream.app -> the folder to install back into.
    installDir: path.resolve(process.resourcesPath, "..", "..", ".."),
    logPath: path.join(app.getPath("logs"), "update.log"),
    getDismissed: () => settingsStore.get().dismissedUpdateVersion,
    setDismissed: (version) => settingsStore.setDismissedUpdateVersion(version),
    onChange: (state) => {
      updateTrayMenu();
      if (win && !win.isDestroyed()) win.webContents.send("update-changed", state);
    },
  });
  void updater.check();
  setInterval(() => void updater.check(), UPDATE_CHECK_MS);
}

handleFromWindow("update:get", () => updater?.state() ?? { phase: "idle" });
handleFromWindow("update:start", () => updater?.update());
handleFromWindow("update:later", () => updater?.later());
handleFromWindow("update:copy-command", () => {
  if (updater) clipboard.writeText(updater.command());
});
handleFromWindow("update:show-log", () => {
  if (updater) void shell.openPath(updater.logPath);
});

function buildTrayMenuTemplate() {
  const currentLanguage = settingsStore ? settingsStore.get().inputLanguage : "en";
  const languageSubmenu = [
    ...TRAY_QUICK_LANGUAGES.map((code) => ({
      label: code === "auto" ? "Auto" : LANGUAGE_NAMES[code],
      type: "radio",
      checked: currentLanguage === code,
      click: () => {
        if (settingsStore) settingsStore.setInputLanguage(code);
      },
    })),
    { type: "separator" },
    { label: "More…", click: () => openWindowTo("settings") },
  ];

  const menuTemplate = [
    ...updateMenuItems(),
    { label: "Open Window", click: createWindow },
    { label: "Dictation Language", submenu: languageSubmenu },
    { type: "separator" },
  ];

  if (isDev) {
    menuTemplate.push(
      {
        label: "Debug: tray state",
        submenu: Object.keys(TRAY_ICON_FILES).map((state) => ({
          label: state,
          click: () => setTrayState(state),
        })),
      },
      { type: "separator" }
    );
  }

  menuTemplate.push({ label: "Quit OpenStream", click: () => app.quit() });
  return menuTemplate;
}

// Rebuilt (not just re-shown) on every settings change, not only a language
// switch from the tray itself - the radio item has to track a change made
// from the Settings window too, and rebuilding the whole menu is the only
// way Electron offers to update it.
function updateTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate(buildTrayMenuTemplate()));
}

function createTray() {
  loadTrayIcons();
  tray = new Tray(trayIcons.idle);
  setTrayState("idle");
  updateTrayMenu();
  if (settingsStore) settingsStore.onChange(updateTrayMenu);
}

function isCaptureSender(event) {
  return captureWin && !captureWin.isDestroyed() && event.sender === captureWin.webContents;
}

ipcMain.on("capture-ready", (event) => {
  if (!isCaptureSender(event)) return;
  captureReady = true;
  maybeStartHotkey();
});

// The start sound waits for the microphone to deliver its first frame, so it
// marks the moment speech is actually being recorded. A cancel before then
// has already dropped the press.
ipcMain.on("mic-live", (event) => {
  if (!isCaptureSender(event)) return;
  if (recordingPresses.has(currentPressId) && soundCuesEnabled()) soundCues.recordingStarted();
});

ipcMain.on("recording-complete", (event, arrayBuffer, timing) => {
  if (!isCaptureSender(event)) return;
  void handleCompletedRecording(Buffer.from(arrayBuffer), timing);
});

ipcMain.on("sound-level", (event, level) => {
  if (!isCaptureSender(event) || !overlayWin || overlayWin.isDestroyed()) return;
  const normalizedLevel = Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0;
  overlayWin.webContents.send("sound-level", normalizedLevel);
});

function isOverlaySender(event) {
  return overlayWin && !overlayWin.isDestroyed() && event.sender === overlayWin.webContents;
}

// Clicking a control on the pill makes macOS activate OpenStream even though
// the pill is not focusable (app.hide() did not hand focus back), so activate
// the app the user was in. NSRunningApplication.activate only raises it:
// `open -b` would send a reopen event, making a window-less
// Finder/Safari/TextEdit open a new window, and for OpenStream itself would
// fire app.on("activate") and show our window from an overlay callback.
function returnFocusTo(priorApp) {
  void Promise.resolve(priorApp).then((bundleId) => {
    if (typeof bundleId !== "string" || !/^[A-Za-z0-9.-]+$/.test(bundleId)) return;
    if (bundleId === "com.openstream.app" || bundleId === "com.github.Electron") return;
    require("child_process").execFile(
      "/usr/bin/osascript",
      [
        "-l", "JavaScript", "-e",
        "function run(a){ObjC.import('AppKit');" +
          "var l=$.NSRunningApplication.runningApplicationsWithBundleIdentifier(a[0]);" +
          "if(l.count>0) l.objectAtIndex(0).activateWithOptions(2);}",
        bundleId,
      ],
      { timeout: 4000 },
      () => {},
    );
  });
}

ipcMain.on("cancel-dictation", (event) => {
  if (!isOverlaySender(event)) return;
  const priorApp = recordingPresses.get(currentPressId)?.frontmostRead;
  pushToTalkCoordinator.cancel();
  returnFocusTo(priorApp);
});

ipcMain.on("call-pill-action", (event, action) => {
  if (!isOverlaySender(event)) return;
  const priorApp = callPillPriorApp;
  if (action === "transcribe") void callCoordinator.accept();
  else if (action === "decline") callCoordinator.decline();
  else if (action === "stop") void callCoordinator.stop();
  else return;
  returnFocusTo(priorApp);
});

ipcMain.on("dismiss-held-result", (event) => {
  if (!isOverlaySender(event)) return;
  // The panel is focusable, so a click on it makes OpenStream frontmost;
  // the paste it suggests must land where the person was typing.
  returnFocusTo(heldResultController.dismiss());
});

ipcMain.on("recording-error", (event, message) => {
  if (!isCaptureSender(event)) return;
  console.error("[dictation] capture failed:", message);
  // The microphone opens only for a press, so every capture error belongs to
  // the current one.
  const press = recordingPresses.get(currentPressId);
  if (press) failureCounter.count("mic-error", press);
  setUserVisibleState("idle");
});

handleFromWindow("settings:get", () => settingsStore.get());

// Is an HTTP server answering on this URL at all? Any response - even a
// 404 - means the process is up and listening; a connection error or
// timeout means it's still loading its shaders (cold start is 15-20s -
// measured at first launch). Used only for the Home page's status section.
function probeHttp(url, timeoutMs = 800) {
  return new Promise((resolve) => {
    const request = http.get(url, (response) => {
      response.resume();
      resolve(true);
    });
    request.setTimeout(timeoutMs, () => request.destroy());
    request.on("error", () => resolve(false));
  });
}

// Just the launch-at-login toggle. The broader startup behaviour (issue
// #135) - whether the window shows, notifications - is out of scope here.
handleFromWindow("app:get-login-item", () => app.getLoginItemSettings().openAtLogin);
handleFromWindow("app:set-login-item", (event, enabled) => {
  // openAsHidden: a login launch should start silently in the tray, not
  // throw the window up - it's a background dictation tool (#135).
  app.setLoginItemSettings({ openAtLogin: Boolean(enabled), openAsHidden: Boolean(enabled) });
  return app.getLoginItemSettings().openAtLogin;
});

// #47: the permission verdict. Accessibility + Input Monitoring come from
// the accessibility helper (which sees the grant as the Electron host that
// owns it does); Microphone from Electron. A helper that can't answer
// leaves those two "unknown", which `evaluatePermissions` treats as
// blocking - we can't confirm push-to-talk will work.
const permissionProbe = createPermissionProbe();
const systemAudioProbe = createSystemAudioProbe();

// Null when the probe could not answer: the watcher then keeps its last
// verdict, so a timed-out probe is never read as a revoked grant (which would
// restart the helper on the next good reading).
async function readPermissions() {
  const [fromProbe, systemAudio] = await Promise.all([permissionProbe.check(), systemAudioProbe.check()]);
  if (!fromProbe) return null;
  return evaluatePermissions({
    accessibility: fromProbe.accessibility,
    inputMonitoring: fromProbe.inputMonitoring,
    microphone: systemPreferences.getMediaAccessStatus("microphone"),
    systemAudio,
  });
}

// Fast polling is only worth a process per second while someone is looking
// at the onboarding window with a grant (the microphone included) still open.
function wantsFastPermissionPolling(verdict) {
  // System Audio Recording is optional and its status costs a second process
  // per reading, so waiting on it never speeds the polling up; the slow
  // poll still notices a grant.
  return (
    Boolean(win) &&
    Object.entries(verdict.grants).some(([key, state]) => key !== "systemAudio" && state !== "granted")
  );
}

// A grant made in System Settings reaches the app within a second: the
// watcher polls, tells the window, and restarts the one helper that holds a
// stale answer. It never opens or focuses the window (AGENTS.md invariant) -
// it only updates one that is already open.
const permissionWatcher = createPermissionWatcher({
  check: readPermissions,
  wantsFast: wantsFastPermissionPolling,
  // Every reading costs a helper process (two with System Audio). With the
  // window closed and nothing missing there is nobody to show a change to, so
  // the polling stops; opening the window wakes it, and a revoke made
  // in the meantime shows up then.
  isIdle: (verdict) => !win && verdict.ok,
  onChange: (verdict, { newlyGranted, first }) => {
    updateTrayForPermissions(verdict);
    if (!first && newlyGranted.includes("accessibility")) accessibilityHelper.restart();
    if (win && !win.isDestroyed()) {
      win.webContents.send("permissions-changed", verdict);
      win.webContents.send("health-changed");
    }
  },
});

// A fresh reading (deduplicated with the watcher's own). When the probe
// can't answer and nothing was read before, report what can't be confirmed.
async function checkPermissions() {
  return (
    (await permissionWatcher.pollNow()) ??
    evaluatePermissions({
      accessibility: false,
      inputMonitoring: "unknown",
      microphone: systemPreferences.getMediaAccessStatus("microphone"),
      systemAudio: "unknown",
    })
  );
}

handleFromWindow("app:check-permissions", checkPermissions);

// The Allow button of an onboarding step: the one place a macOS prompt is
// raised. Never at launch.
handleFromWindow("app:request-permission", async (event, key) => {
  if (key === "microphone") {
    const granted = await systemPreferences.askForMediaAccess("microphone");
    // macOS shows its prompt once; after a denial only Settings can flip it.
    if (!granted && systemPreferences.getMediaAccessStatus("microphone") === "denied") {
      shell.openExternal(SETTINGS_URLS.microphone);
    }
  } else if (key === "systemAudio") {
    // Asked once; after a denial only System Settings can flip it.
    if ((await systemAudioProbe.request()) === "denied") shell.openExternal(SETTINGS_URLS.systemAudio);
  } else if (key === "inputMonitoring" && (await permissionProbe.check())?.inputMonitoring === "denied") {
    // macOS raises this prompt once; after a denial or a dismissal the
    // request does nothing, so send the user to the switch itself.
    shell.openExternal(SETTINGS_URLS.inputMonitoring);
  } else {
    await permissionProbe.request(key);
  }
  return checkPermissions();
});

// The URL is fixed in package.json, never taken from the renderer, so the
// renderer cannot ask the app to open an arbitrary address.
handleFromWindow("app:open-it-worked", () => shell.openExternal(require("../package.json").itWorkedUrl));

handleFromWindow("app:open-privacy-settings", (event, key) => {
  const url = SETTINGS_URLS[key];
  if (url) shell.openExternal(url);
});

// #254: a crash-looping server is "failed", not perpetually "starting" -
// readiness (is it up?) and supervisor status (is it giving up?) together
// decide what the user is told.
function modelHealth(ready, status) {
  if (ready) return "ready";
  return status === "failed" ? "failed" : "starting";
}

handleFromWindow("app:get-health", async () => {
  const [transcription, rewrite, permissions] = await Promise.all([
    transcriptionHelper.isReady(),
    probeHttp(rewriteModelServer.healthUrl()),
    permissionWatcher.latest() ?? checkPermissions(),
  ]);
  // #257: parked servers aren't "starting" - they won't start until the
  // next dictation, and saying so avoids a panel stuck on "Starting…".
  const asleep = Boolean(idleUnloader && idleUnloader.isUnloaded());
  return {
    permissions: permissions.grants,
    transcriptionModel: asleep ? "asleep" : modelHealth(transcription, transcriptionHelper.status()),
    rewriteModel: asleep ? "asleep" : modelHealth(rewrite, rewriteModelServer.status()),
  };
});

// #138: raw data for the Settings "Copy diagnostics" action - formatting
// into pasteable text happens in the renderer (DiagnosticsSection.tsx),
// same split as History's own retentionSummary().
handleFromWindow("app:get-diagnostics", () => ({
  appVersion: app.getVersion(),
  platform: process.platform,
  arch: process.arch,
  osRelease: os.release(),
  electronVersion: process.versions.electron,
  nodeVersion: process.versions.node,
  crashLog: getCrashLogStore().list(),
}));

handleFromWindow("app:copy-diagnostics", (event, text) => {
  if (typeof text !== "string" || !text) return false;
  clipboard.writeText(text);
  return true;
});

handleFromWindow("app:clear-crash-log", () => getCrashLogStore().clear());

handleFromWindow("app:restart-model", (event, role) => {
  // #254: the "Restart" affordance on the Home System panel.
  if (role === "transcription") transcriptionHelper.restart();
  else if (role === "rewrite") rewriteModelServer.restart();
  else return { ok: false };
  console.log(`[${role} model] restart requested by the user`);
  return { ok: true };
});

handleFromWindow("settings:start-shortcut-capture", (event) => {
  if (!win || win.isDestroyed() || event.sender !== win.webContents) return false;
  shortcutCaptureSender = event.sender;
  void fnShortcutCapture.start();
  return true;
});

handleFromWindow("settings:stop-shortcut-capture", (event) => {
  if (shortcutCaptureSender !== event.sender) return false;
  shortcutCaptureSender = null;
  fnShortcutCapture.stop();
  return true;
});

handleFromWindow("settings:set-shortcut", (event, shortcut) => {
  if (!pushToTalkShortcut) {
    return {
      ok: false,
      kind: "internal-failure",
      message: "Unable to change the Push-to-talk shortcut.",
    };
  }
  return pushToTalkShortcut.replace(shortcut);
});

handleFromWindow("settings:set-break-safe-apps", (event, apps) => {
  // Same shape as settings:set-shortcut: setBreakSafeApps validates and
  // throws on anything malformed, so a bad renderer-side edit can't corrupt
  // the deny-by-default allow-list breakSafety.js enforces.
  const settings = settingsStore.setBreakSafeApps(apps);
  setBreakSafeApplications(settings.breakSafeApps);
  return settings;
});

handleFromWindow("app:get-setup-progress", () => lastSetupProgress);
handleFromWindow("app:retry-model-download", () => {
  retryModelDownload();
});

handleFromWindow("settings:set-term-corrections", (event, entries) => {
  // #321: setTermCorrections validates and throws on anything malformed, the
  // same shape as settings:set-break-safe-apps, so a bad renderer edit can't
  // write a corrupt table that cleanup() would then choke on.
  return settingsStore.setTermCorrections(entries);
});

handleFromWindow("settings:reset-break-safe-apps", () => {
  const settings = settingsStore.setBreakSafeApps([...DEFAULT_BREAK_SAFE_BUNDLE_IDS]);
  setBreakSafeApplications(settings.breakSafeApps);
  return settings;
});

handleFromWindow("settings:set-copy-transcript", (event, enabled) => {
  // #255: validated in the store, same as the other setters.
  return settingsStore.setCopyTranscriptToClipboard(enabled);
});

handleFromWindow("settings:set-idle-unload-minutes", (event, minutes) => {
  // #257: the store validates; the unloader re-arms with the new timeout.
  const settings = settingsStore.setIdleUnloadMinutes(minutes);
  if (idleUnloader) idleUnloader.setIdleMs(settings.idleUnloadMinutes * 60_000);
  return settings;
});

handleFromWindow("settings:set-pause-media", (event, enabled) => {
  // #265: validated in the store, same as the other toggles.
  return settingsStore.setPauseMediaWhileRecording(enabled);
});

handleFromWindow("settings:set-count-failed-presses", (event, enabled) => {
  return settingsStore.setCountFailedPresses(enabled);
});

handleFromWindow("settings:set-sound-cues", (event, enabled) => {
  // #256: validated in the store, same as the other toggles.
  return settingsStore.setSoundCues(enabled);
});

handleFromWindow("settings:set-detect-calls", (event, enabled) => {
  const settings = settingsStore.setDetectCalls(enabled);
  callHelper.setDetecting(settings.detectCalls);
  if (!settings.detectCalls) callCoordinator.detectionDisabled();
  return settings;
});

handleFromWindow("settings:set-overlay-position", (event, position) => {
  // #256: the store validates against OVERLAY_POSITIONS.
  const settings = settingsStore.setOverlayPosition(position);
  // Move it now if it happens to be on screen, so the choice is visible
  // without waiting for the next recording.
  if (overlayWin && !overlayWin.isDestroyed() && overlayWin.isVisible()) positionOverlay();
  return settings;
});

handleFromWindow("settings:set-input-language", (event, language) => {
  // #252: the store validates against the supported code list.
  return settingsStore.setInputLanguage(language);
});

// OPEN-6: the five models described for this Mac and the current dictation
// language, with the recommended one marked, plus the one in use.
handleFromWindow("models:catalog", async () => {
  const settings = settingsStore.get();
  const advice = await adviseModels(settings.inputLanguage, { systemVersion: process.getSystemVersion() });
  return { ...advice, selectedId: settings.transcriptionModel };
});

handleFromWindow("settings:set-transcription-model", (event, id) => {
  const settings = settingsStore.setTranscriptionModel(id);
  // The helper loads one model per process, so this restarts it; the first
  // dictation on a model not yet downloaded waits for the download.
  transcriptionHelper.setModel(id);
  return settings;
});

handleFromWindow("settings:set-microphone-device", (event, deviceId) => {
  // #137: the store validates; pushMicrophoneDevice (subscribed to
  // settingsStore.onChange in createCaptureWindow) picks the change up and
  // tells the capture window.
  return settingsStore.setMicrophoneDeviceId(deviceId);
});

handleFromWindow("settings:set-history-retention-days", (event, days) => {
  // #264: the store validates; recordingHistoryStore reads this fresh on
  // its next write or read, no extra wiring needed here.
  return settingsStore.setHistoryRetentionDays(days);
});

handleFromWindow("settings:set-history-max-entries", (event, count) => {
  return settingsStore.setHistoryMaxEntries(count);
});

// #259: clears the hook when passed null; picking a new script goes through
// settings:pick-post-process-script instead, which sets it in one round trip.
handleFromWindow("settings:set-post-process-script", (event, scriptPath) => {
  return settingsStore.setPostProcessScriptPath(scriptPath);
});

handleFromWindow("settings:pick-post-process-script", async () => {
  if (!win) return null;
  const result = await dialog.showOpenDialog(win, {
    properties: ["openFile"],
    message: "Choose a script to run the finished text through before it's delivered",
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return settingsStore.setPostProcessScriptPath(result.filePaths[0]);
});

// #253: drop-a-file transcription. addFiles is idempotent-safe to call with
// whatever the renderer resolved from a drop or the file picker below - a
// non-string/empty entry is silently skipped by the queue, not an error.
handleFromWindow("file-transcription:add", (event, filePaths) => {
  return fileTranscriptionQueue.addFiles(Array.isArray(filePaths) ? filePaths : []);
});

handleFromWindow("file-transcription:choose-files", async () => {
  if (!win) return [];
  const result = await dialog.showOpenDialog(win, {
    properties: ["openFile", "multiSelections"],
    filters: [
      { name: "Audio", extensions: ["wav", "aiff", "aif", "caf", "m4a", "mp4", "mp3", "aac", "flac"] },
      { name: "All Files", extensions: ["*"] },
    ],
  });
  if (result.canceled) return [];
  return fileTranscriptionQueue.addFiles(result.filePaths);
});

handleFromWindow("file-transcription:get-queue", () => fileTranscriptionQueue.getJobs());
handleFromWindow("file-transcription:retry", (event, id) => fileTranscriptionQueue.retry(id));
handleFromWindow("file-transcription:remove", (event, id) => fileTranscriptionQueue.remove(id));
handleFromWindow("file-transcription:clear-finished", () => fileTranscriptionQueue.clearFinished());

handleFromWindow("file-transcription:copy", (event, id) => {
  const job = fileTranscriptionQueue.getJobs().find((candidate) => candidate.id === id);
  if (!job || typeof job.text !== "string") return { ok: false, reason: "no transcript to copy" };
  clipboard.writeText(job.text);
  return { ok: true };
});

// #253: "save alongside the file" - same directory, same name, .txt
// extension. An explicit user action (they clicked Save), so a repeat
// click overwriting its own earlier save is expected, not guarded against.
handleFromWindow("file-transcription:save", (event, id) => {
  const job = fileTranscriptionQueue.getJobs().find((candidate) => candidate.id === id);
  if (!job || typeof job.text !== "string") return { ok: false, reason: "no transcript to save" };
  const outPath = path.join(path.dirname(job.path), `${path.basename(job.path, path.extname(job.path))}.txt`);
  try {
    fs.writeFileSync(outPath, job.text, "utf8");
    return { ok: true, path: outPath };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : String(error) };
  }
});

// #19: pick an app from disk instead of hunting down its bundle id by
// hand. Returns { bundleId, name } for the renderer to add, or null if the
// dialog was cancelled; a bundle with no readable identifier rejects.
const bundleIdReader = createBundleIdReader();
handleFromWindow("settings:pick-break-safe-app", async () => {
  if (!win) return null;
  const result = await dialog.showOpenDialog(win, {
    defaultPath: "/Applications",
    properties: ["openFile"],
    filters: [{ name: "Applications", extensions: ["app"] }],
    message: "Choose an app where a paragraph break should insert a real newline",
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  return bundleIdReader.readBundleId(result.filePaths[0]);
});

// #16: setting the path persists it and triggers a rescan in the same
// round trip, so the settings window can show the resulting status (or
// error) without a second call. A failed scan (bad path, not a git repo)
// rejects the promise and leaves both the persisted path and the previous
// cache as they were - see vocabularyCache.js.
handleFromWindow("settings:set-vocabulary-path", async (event, projectPath) => {
  const settings = settingsStore.setVocabularyProjectPath(projectPath);
  await vocabulary.rescan(settings.vocabularyProjectPath);
  return { settings, status: vocabulary.getStatus() };
});

handleFromWindow("vocabulary:rescan", async () => {
  await vocabulary.rescan(settingsStore.get().vocabularyProjectPath);
  return vocabulary.getStatus();
});

handleFromWindow("vocabulary:get-status", () => vocabulary.getStatus());

handleFromWindow("vocabulary:choose-folder", async () => {
  if (!win) return null;
  const result = await dialog.showOpenDialog(win, { properties: ["openDirectory"] });
  if (result.canceled || result.filePaths.length === 0) return null;
  return result.filePaths[0];
});

// #136: a lightweight recall log of recent dictations - see
// recordingHistoryStore.js. The renderer gets the initial snapshot via
// get(), then live updates via the "recording-history:changed" push
// (wired in the startup block above, next to where the store is created).
handleFromWindow("recording-history:get", () => (recordingHistoryStore ? recordingHistoryStore.list() : []));

handleFromWindow("recording-history:remove", (event, id) => {
  if (!recordingHistoryStore) return [];
  return recordingHistoryStore.remove(id);
});

handleFromWindow("recording-history:clear", () => {
  if (!recordingHistoryStore) return [];
  return recordingHistoryStore.clear();
});

// Calls page: the store pushes "calls:changed" with every change; handlers
// return the fresh list so the page never waits for the push.
handleFromWindow("calls:get", () => (callStore ? callViews() : []));

handleFromWindow("calls:rename-speaker", (event, id, speaker, name) => {
  callStore?.renameSpeaker(id, speaker, name);
  return callStore ? callViews() : [];
});

handleFromWindow("calls:remove", (event, id) => {
  callStore?.remove(id);
  return callStore ? callViews() : [];
});

handleFromWindow("calls:retry", (event, id) => Boolean(callPipeline?.retry(id)));

handleFromWindow("calls:copy", (event, id) => {
  const call = callStore?.get(id);
  if (!call?.turns) return false;
  clipboard.writeText(markdownOf(viewOf(call)));
  return true;
});

handleFromWindow("calls:export", async (event, id) => {
  const call = callStore?.get(id);
  if (!call?.turns || !win) return { ok: false };
  const stamp = new Date(call.startedAt).toISOString().slice(0, 16).replace(/[T:]/g, "-");
  const result = await dialog.showSaveDialog(win, {
    defaultPath: path.join(app.getPath("documents"), `${call.appName || "call"}-${stamp}.md`),
    filters: [{ name: "Markdown", extensions: ["md"] }],
  });
  if (result.canceled || !result.filePath) return { ok: false };
  fs.writeFileSync(result.filePath, markdownOf(viewOf(call)), "utf8");
  return { ok: true, path: result.filePath };
});

const appNameLookup = createAppNameLookup();
handleFromWindow("recording-history:app-names", (event, bundleIds) => appNameLookup.lookup(bundleIds));

handleFromWindow("recording-history:copy", (event, text) => {
  if (typeof text !== "string" || !text) return false;
  clipboard.writeText(text);
  return true;
});

// A second launch attempt hits this instead of silently doing nothing (or
// worse, silently doing everything twice) - bring the settings window
// forward so there's visible proof this instance is the one that's running.
app.on("second-instance", () => {
  createWindow();
});

// Clicking the Dock icon with no window open re-creates it (issue #209).
// The icon only exists while a window is open or for the moment after it
// closes, so this mostly covers that gap.
app.on("activate", () => {
  createWindow();
});

app.whenReady().then(() => {
  installContentSecurityPolicy();
  const settingsPath = path.join(app.getPath("userData"), "settings.json");
  // First ever launch (no settings file yet) opens the window so a new
  // user sees the app came up and what the shortcut is. Later launches
  // stay silent in the tray - it's a background tool, not something that
  // should throw a window up every login. See issue #209.
  const isFirstLaunch = !fs.existsSync(settingsPath);
  // #135: a launch triggered by the login item never opens the Home
  // window, even on a first run - the user asked for it to start quietly.
  // A missing permission still surfaces (below) because that's actionable.
  const launchedAtLogin = process.platform === "darwin" && app.getLoginItemSettings().wasOpenedAtLogin;
  settingsStore = createSettingsStore({ filePath: settingsPath });
  // #136: same userData directory as settings, its own file. #264: the
  // retention policy is read fresh from settings on every write/read, so a
  // change in Settings takes effect immediately - see recordingHistoryStore.js.
  recordingHistoryStore = createRecordingHistoryStore({
    filePath: path.join(app.getPath("userData"), "recording-history.json"),
    getRetentionPolicy: () => ({
      maxEntries: settingsStore.get().historyMaxEntries,
      retentionDays: settingsStore.get().historyRetentionDays,
    }),
  });
  startCallPipeline();
  recordingHistoryStore.onChange((entries) => {
    if (win && !win.isDestroyed()) win.webContents.send("recording-history:changed", entries);
  });
  createApplicationMenu();
  pushToTalkShortcut = createPushToTalkShortcutController({
    settingsStore,
    createHelper: hotkeyHelper.createHotkeyHelper,
    onKeyDown: beginPushToTalk,
    onKeyUp: pushToTalkCoordinator.keyUp,
    onDiagnostic: (message) => console.error(`[hotkey-helper] ${message}`),
  });
  setBreakSafeApplications(settingsStore.get().breakSafeApps);
  // Fire-and-forget: a scan failing here (bad/moved path since last run)
  // must not block startup. It just means vocabulary biasing stays off
  // until the user opens Settings and fixes or re-picks the path.
  const configuredProjectPath = settingsStore.get().vocabularyProjectPath;
  if (configuredProjectPath) {
    vocabulary.rescan(configuredProjectPath).catch((error) => {
      console.error("[vocabulary] initial scan failed:", error.message);
    });
  }
  createTray();
  startUpdateCheck();
  createCaptureWindow();
  createOverlayWindow();
  accessibilityHelper.start();
  callHelper.setDetecting(settingsStore.get().detectCalls);
  callHelper.start();
  permissionWatcher.start();

  // #47: if a hard grant is missing, the app silently does nothing on every
  // push-to-talk - so open the window on the Permissions view and say so.
  const checkPermissionsAndSurface = () =>
    checkPermissions()
      .then((verdict) => {
        updateTrayForPermissions(verdict);
        if (!verdict.ok || (isFirstLaunch && !launchedAtLogin)) openWindowTo("permissions");
      })
      .catch((error) => {
        console.error("[permissions] startup check failed:", error);
        if (isFirstLaunch && !launchedAtLogin) openWindowTo("permissions");
      });

  // #135: the two model servers stay resident for the app's life (#29), so
  // they start here rather than per-dictation. At login, hold them back a
  // few seconds so the ~15-20s Metal warm-up isn't competing with
  // everything else macOS is starting.
  const startTranscription = () => {
    const storedModel = settingsStore.get().transcriptionModel;
    transcriptionHelper.setModel(isModelId(storedModel) ? storedModel : DEFAULT_MODEL_ID);
    transcriptionHelper.start();
    // #254: a crash-looping server updates the tray tooltip and nudges the
    // window open, the same way a missing permission does - a dictation tool
    // that silently does nothing is indistinguishable from a broken hotkey.
    transcriptionHelper.onStatusChange((status) => reflectModelStatus("transcription", status));
  };
  // llama-server keeps the prompt it last read, so one throwaway edit spares
  // the first dictation about 0.35 s of reading the fixed instructions.
  // Refused until the model has loaded, hence the retries.
  const primeLightEdit = async () => {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      try {
        await lightEdit.edit("hello");
        return;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    console.error("[light edit] priming never succeeded, so the first long dictation will be slower");
  };
  const startRewriteServer = () => {
    rewriteModelReady = true;
    rewriteModelServer.start();
    rewriteModelServer.onStatusChange((status) => reflectModelStatus("rewrite", status));
    primeLightEdit();
  };

  // #257: park the model servers after a long idle, reload on the next
  // dictation. Off unless the user sets a timeout in Settings.
  idleUnloader = createIdleUnloader({
    idleMs: settingsStore.get().idleUnloadMinutes * 60_000,
    onUnload: () => {
      console.log("[models] idle - unloading the model servers to free memory");
      transcriptionHelper.stop();
      rewriteModelServer.stop();
    },
    onReload: () => {
      console.log("[models] reloading the model servers after idle");
      transcriptionHelper.start();
      if (rewriteModelReady) rewriteModelServer.start();
    },
  });

  // #249: a packaged app ships without the model weights and fetches them
  // on first run, shown in the onboarding window. Dictation does not wait for
  // it: an upgrade that changes the rewrite model would otherwise leave the
  // hotkey off for the whole 1 GB download, though dictation works without
  // the model.
  const bringUpModels = async () => {
    if (!modelsReady) {
      modelsReady = true;
      startTranscription();
      maybeStartHotkey();
    }
    try {
      await ensureModels({ onProgress: sendSetupProgress });
      sendSetupProgress({ phase: "ready" });
      if (!rewriteModelReady) startRewriteServer();
    } catch (error) {
      console.error("[setup] model download failed:", error.message);
      sendSetupProgress({ phase: "error", message: error.message });
    }
  };
  retryModelDownload = bringUpModels;

  if (modelsMissing()) {
    const surface = surfaceForMissingModels({ launchedAtLogin });
    if (surface) openWindowTo(surface);
    void bringUpModels();
    checkPermissionsAndSurface();
  } else {
    if (launchedAtLogin) setTimeout(bringUpModels, 3000);
    else bringUpModels();
    checkPermissionsAndSurface();
  }
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  fnShortcutCapture.stop();
  shortcutCaptureSender = null;
  pushToTalkShortcut?.stop();
  idleUnloader?.stop();
  permissionWatcher.stop();
  accessibilityHelper.stop();
  callHelper.stop();
  transcriptionHelper.stop();
  rewriteModelServer.stop();
});

// Closing the desktop window backgrounds the app - the tray icon, the
// global hotkey and the resident model servers all stay alive. Quit is
// always explicit: Cmd-Q, the App menu, or the tray's "Quit OpenStream".
// See issue #209.
app.on("window-all-closed", (event) => {
  event.preventDefault();
});
