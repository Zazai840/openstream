// AGENTS.md invariant: the desktop window is only opened by an explicit user
// action. These two helpers hold the model-related decisions that used to
// open it, and are handed no window opener, so they cannot raise it.

// #254: a model server entering / leaving its crash-looped state. The tray
// and the open window (if any) reflect it; a failure mid-dictation must not
// pull the window forward over the user's target app.
function createModelStatusReflector({ failedModels, refreshTray, notifyWindow, log }) {
  return (role, status) => {
    if (status === "failed") failedModels.add(role);
    else failedModels.delete(role);
    log(`[${role} model] status: ${status}`);
    refreshTray();
    notifyWindow("health-changed");
  };
}

// Missing models are fetched with progress shown in the onboarding window,
// but only when the user launched the app; a login launch stays in the menu bar.
function surfaceForMissingModels({ launchedAtLogin }) {
  return launchedAtLogin ? null : "permissions";
}

module.exports = { createModelStatusReflector, surfaceForMissingModels };
