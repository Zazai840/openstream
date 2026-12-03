// The Dock icon is visible only while the desktop window is open; the menu
// bar icon is always there. Electron's dock.hide() does nothing when called
// within a second of the previous call (docs/research/issue-208), so a hide
// is deferred and re-checked: closing a window straight after opening one
// must not strand a Dock icon with no window behind it.
const HIDE_DELAY_MS = 1200;

function createDockController({
  dock,
  isWindowOpen,
  hideDelayMs = HIDE_DELAY_MS,
  setTimer = setTimeout,
  clearTimer = clearTimeout,
}) {
  let hideTimer = null;

  function cancelPendingHide() {
    if (hideTimer === null) return;
    clearTimer(hideTimer);
    hideTimer = null;
  }

  return {
    // Start (and any time the app is rebuilt around) with no Dock icon.
    hideNow() {
      cancelPendingHide();
      dock.hide();
    },
    windowOpened() {
      cancelPendingHide();
      if (!dock.isVisible()) return Promise.resolve(dock.show());
      return Promise.resolve();
    },
    windowClosed() {
      cancelPendingHide();
      hideTimer = setTimer(() => {
        hideTimer = null;
        if (!isWindowOpen()) dock.hide();
      }, hideDelayMs);
    },
  };
}

module.exports = { createDockController };
