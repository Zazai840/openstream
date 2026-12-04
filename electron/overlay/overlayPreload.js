const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("openstreamOverlay", {
  onStateChange(callback) {
    ipcRenderer.on("dictation-state", (_event, state) => callback(state));
  },
  onSoundLevel(callback) {
    ipcRenderer.on("sound-level", (_event, level) => callback(level));
  },
  onHeldResult(callback) {
    ipcRenderer.on("held-result", (_event, text) => callback(text));
  },
  onVoiceEditMessage(callback) {
    ipcRenderer.on("voice-edit-message", (_event, text) => callback(text));
  },
  onHeldResultCopied(callback) {
    ipcRenderer.on("held-result-copied", () => callback());
  },
  onCallPill(callback) {
    ipcRenderer.on("call-pill", (_event, details) => callback(details));
  },
  callPillAction(action) {
    ipcRenderer.send("call-pill-action", action);
  },
  onLeaving(callback) {
    ipcRenderer.on("overlay-leaving", () => callback());
  },
  onHover(callback) {
    ipcRenderer.on("overlay-hover", (_event, over) => callback(over === true));
  },
  cancelDictation() {
    ipcRenderer.send("cancel-dictation");
  },
  copyHeldResult() {
    ipcRenderer.send("copy-held-result");
  },
  dismissHeldResult() {
    ipcRenderer.send("dismiss-held-result");
  },
});
