const { contextBridge, ipcRenderer, webUtils } = require("electron");

// Main asks the shell to switch pages (the App menu's "Settings…" item,
// the tray). Returns an unsubscribe so the renderer can clean up.
function onNavigate(callback) {
  const listener = (_event, page) => callback(page);
  ipcRenderer.on("navigate", listener);
  return () => ipcRenderer.removeListener("navigate", listener);
}

// Live dictation activity - "idle" | "recording" | "transcribing" - so the
// Home page can reflect what the app is doing. Returns an unsubscribe.
function onDictationState(callback) {
  const listener = (_event, state) => callback(state);
  ipcRenderer.on("dictation-state", listener);
  return () => ipcRenderer.removeListener("dictation-state", listener);
}

// #249: first-run model-download progress for the onboarding window.
function onSetupProgress(callback) {
  const listener = (_event, progress) => callback(progress);
  ipcRenderer.on("setup-progress", listener);
  return () => ipcRenderer.removeListener("setup-progress", listener);
}

// Main pushes the whole permission verdict whenever a grant changes (the user
// flipped a switch in System Settings), so the onboarding steps tick without
// a button press. Returns an unsubscribe.
function onPermissionsChanged(callback) {
  const listener = (_event, verdict) => callback(verdict);
  ipcRenderer.on("permissions-changed", listener);
  return () => ipcRenderer.removeListener("permissions-changed", listener);
}

// #254: main pushes this when a model server's health changes (a crash
// loop, or a recovery), so the System panel refreshes without waiting for
// its poll. Carries no payload - the renderer re-fetches getHealth().
function onHealthChanged(callback) {
  const listener = () => callback();
  ipcRenderer.on("health-changed", listener);
  return () => ipcRenderer.removeListener("health-changed", listener);
}

// #253: main pushes the full job list after every queue change - a drop, a
// retry, a job finishing - so the renderer just re-renders from the array
// rather than tracking a diff.
function onFileTranscriptionQueue(callback) {
  const listener = (_event, jobs) => callback(jobs);
  ipcRenderer.on("file-transcription:queue", listener);
  return () => ipcRenderer.removeListener("file-transcription:queue", listener);
}

// #136: main pushes the full history list whenever it changes (a new
// dictation, a remove, a clear) - the History page re-renders from the
// snapshot rather than diffing.
function onRecordingHistory(callback) {
  const listener = (_event, entries) => callback(entries);
  ipcRenderer.on("recording-history:changed", listener);
  return () => ipcRenderer.removeListener("recording-history:changed", listener);
}

// The renderer's only route to the main process, per contextIsolation - see
// the settings window's webPreferences in main.js. First surface: settings
// (#19). This will grow to cover the hotkey helper, the accessibility
// helper, and the transcription model server as those get their own UI.
contextBridge.exposeInMainWorld("openstream", {
  app: {
    getHealth: () => ipcRenderer.invoke("app:get-health"),
    getLoginItem: () => ipcRenderer.invoke("app:get-login-item"),
    setLoginItem: (enabled) => ipcRenderer.invoke("app:set-login-item", enabled),
    checkPermissions: () => ipcRenderer.invoke("app:check-permissions"),
    requestPermission: (key) => ipcRenderer.invoke("app:request-permission", key),
    openItWorked: () => ipcRenderer.invoke("app:open-it-worked"),
    openPrivacySettings: (key) => ipcRenderer.invoke("app:open-privacy-settings", key),
    getSetupProgress: () => ipcRenderer.invoke("app:get-setup-progress"),
    retryModelDownload: () => ipcRenderer.invoke("app:retry-model-download"),
    restartModel: (role) => ipcRenderer.invoke("app:restart-model", role),
    getDiagnostics: () => ipcRenderer.invoke("app:get-diagnostics"),
    copyDiagnostics: (text) => ipcRenderer.invoke("app:copy-diagnostics", text),
    clearCrashLog: () => ipcRenderer.invoke("app:clear-crash-log"),
  },
  update: {
    get: () => ipcRenderer.invoke("update:get"),
    start: () => ipcRenderer.invoke("update:start"),
    later: () => ipcRenderer.invoke("update:later"),
    copyCommand: () => ipcRenderer.invoke("update:copy-command"),
    showLog: () => ipcRenderer.invoke("update:show-log"),
    onChange: (callback) => {
      const listener = (_event, state) => callback(state);
      ipcRenderer.on("update-changed", listener);
      return () => ipcRenderer.removeListener("update-changed", listener);
    },
  },
  settings: {
    get: () => ipcRenderer.invoke("settings:get"),
    setShortcut: (shortcut) => ipcRenderer.invoke("settings:set-shortcut", shortcut),
    startShortcutCapture: () => ipcRenderer.invoke("settings:start-shortcut-capture"),
    stopShortcutCapture: () => ipcRenderer.invoke("settings:stop-shortcut-capture"),
    onShortcutCaptured: (callback) => {
      const listener = (_event, shortcut) => callback(shortcut);
      ipcRenderer.on("settings:shortcut-captured", listener);
      return () => ipcRenderer.removeListener("settings:shortcut-captured", listener);
    },
    setBreakSafeApps: (apps) => ipcRenderer.invoke("settings:set-break-safe-apps", apps),
    resetBreakSafeApps: () => ipcRenderer.invoke("settings:reset-break-safe-apps"),
    pickBreakSafeApp: () => ipcRenderer.invoke("settings:pick-break-safe-app"),
    setVocabularyProjectPath: (projectPath) => ipcRenderer.invoke("settings:set-vocabulary-path", projectPath),
    setTermCorrections: (entries) => ipcRenderer.invoke("settings:set-term-corrections", entries),
    setCopyTranscript: (enabled) => ipcRenderer.invoke("settings:set-copy-transcript", enabled),
    setIdleUnloadMinutes: (minutes) => ipcRenderer.invoke("settings:set-idle-unload-minutes", minutes),
    setPauseMediaWhileRecording: (enabled) => ipcRenderer.invoke("settings:set-pause-media", enabled),
    setCountFailedPresses: (enabled) => ipcRenderer.invoke("settings:set-count-failed-presses", enabled),
    setSoundCues: (enabled) => ipcRenderer.invoke("settings:set-sound-cues", enabled),
    setDetectCalls: (enabled) => ipcRenderer.invoke("settings:set-detect-calls", enabled),
    setOverlayPosition: (position) => ipcRenderer.invoke("settings:set-overlay-position", position),
    setInputLanguage: (language) => ipcRenderer.invoke("settings:set-input-language", language),
    setTranscriptionModel: (id) => ipcRenderer.invoke("settings:set-transcription-model", id),
    setMicrophoneDeviceId: (deviceId) => ipcRenderer.invoke("settings:set-microphone-device", deviceId),
    setHistoryRetentionDays: (days) => ipcRenderer.invoke("settings:set-history-retention-days", days),
    setHistoryMaxEntries: (count) => ipcRenderer.invoke("settings:set-history-max-entries", count),
    setPostProcessScript: (scriptPath) => ipcRenderer.invoke("settings:set-post-process-script", scriptPath),
    pickPostProcessScript: () => ipcRenderer.invoke("settings:pick-post-process-script"),
  },
  models: {
    catalog: () => ipcRenderer.invoke("models:catalog"),
  },
  vocabulary: {
    rescan: () => ipcRenderer.invoke("vocabulary:rescan"),
    getStatus: () => ipcRenderer.invoke("vocabulary:get-status"),
    chooseFolder: () => ipcRenderer.invoke("vocabulary:choose-folder"),
  },
  // #253: drop-a-file transcription.
  fileTranscription: {
    add: (filePaths) => ipcRenderer.invoke("file-transcription:add", filePaths),
    chooseFiles: () => ipcRenderer.invoke("file-transcription:choose-files"),
    getQueue: () => ipcRenderer.invoke("file-transcription:get-queue"),
    retry: (id) => ipcRenderer.invoke("file-transcription:retry", id),
    remove: (id) => ipcRenderer.invoke("file-transcription:remove", id),
    clearFinished: () => ipcRenderer.invoke("file-transcription:clear-finished"),
    copy: (id) => ipcRenderer.invoke("file-transcription:copy", id),
    save: (id) => ipcRenderer.invoke("file-transcription:save", id),
  },
  // #253: resolves a dropped File object to its real filesystem path.
  // webUtils.getPathForFile supersedes the old (deprecated, removed)
  // File.path augmentation - only callable from the preload/main context,
  // which is why this exists as a bridge method rather than something the
  // renderer reaches for directly.
  files: {
    getPathForFile: (file) => webUtils.getPathForFile(file),
  },
  recordingHistory: {
    get: () => ipcRenderer.invoke("recording-history:get"),
    remove: (id) => ipcRenderer.invoke("recording-history:remove", id),
    clear: () => ipcRenderer.invoke("recording-history:clear"),
    copy: (text) => ipcRenderer.invoke("recording-history:copy", text),
    getAppNames: (bundleIds) => ipcRenderer.invoke("recording-history:app-names", bundleIds),
  },
  calls: {
    get: () => ipcRenderer.invoke("calls:get"),
    renameSpeaker: (id, speaker, name) => ipcRenderer.invoke("calls:rename-speaker", id, speaker, name),
    remove: (id) => ipcRenderer.invoke("calls:remove", id),
    retry: (id) => ipcRenderer.invoke("calls:retry", id),
    copy: (id) => ipcRenderer.invoke("calls:copy", id),
    export: (id) => ipcRenderer.invoke("calls:export", id),
  },
  onCalls: (callback) => {
    const listener = (_event, calls) => callback(calls);
    ipcRenderer.on("calls:changed", listener);
    return () => ipcRenderer.removeListener("calls:changed", listener);
  },
  onNavigate,
  onDictationState,
  onSetupProgress,
  onPermissionsChanged,
  onHealthChanged,
  onFileTranscriptionQueue,
  onRecordingHistory,
});
